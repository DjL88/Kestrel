//! Wi-Fi (or Ethernet) link to a camera for tethered shooting: PTP/IP's two TCP connections to the camera's port 15740.
//! Only the byte streams live here: connect, write, read what has arrived, close. The PTP/IP protocol itself is
//! InFlight's shared code in `src/core/ptpIp.ts` (on top of `ptp.ts`), the same as over USB.
//!
//! Only cameras on the local network can be reached: an address must be a private, link-local or loopback one, so
//! this link can never be pointed at a host on the internet. Nothing is sent anywhere else.

use std::collections::HashMap;
use std::io::{ErrorKind, Read, Write};
use std::net::{IpAddr, SocketAddr, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub const PTPIP_PORT: u16 = 15740;

/// A camera is on the local network: private (10/8, 172.16/12, 192.168/16), link-local, loopback or unique-local IPv6.
pub fn is_local_address(ip: &IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_private() || v4.is_link_local() || v4.is_loopback(),
        IpAddr::V6(v6) => v6.is_loopback() || (v6.segments()[0] & 0xfe00) == 0xfc00 || (v6.segments()[0] & 0xffc0) == 0xfe80,
    }
}

/// One connection's two halves, each with its own lock, so a slow read never holds up a write (an event-link Pong).
pub struct Link {
    reader: Mutex<TcpStream>,
    writer: Mutex<TcpStream>,
}

#[derive(Default)]
pub struct Links {
    next: Mutex<u32>,
    open: Mutex<HashMap<u32, Arc<Link>>>,
}

impl Links {
    pub fn connect(&self, host: &str, port: u16, timeout: Duration) -> Result<u32, String> {
        let ip: IpAddr = host.trim().parse().map_err(|_| "Type the camera's address as numbers, such as 192.168.1.1.".to_string())?;
        if !is_local_address(&ip) {
            return Err("That address is not on this network. A camera's address usually starts 192.168, 10. or 172.".to_string());
        }
        let stream = TcpStream::connect_timeout(&SocketAddr::new(ip, port), timeout)
            .map_err(|error| format!("The camera did not answer at {ip}. Check that it is in \"connect to computer\" mode on the same network. ({error})"))?;
        let _ = stream.set_nodelay(true);
        let writer = stream.try_clone().map_err(|error| error.to_string())?;
        let link = Arc::new(Link { reader: Mutex::new(stream), writer: Mutex::new(writer) });
        let id = {
            let mut next = self.next.lock().map_err(|_| "busy".to_string())?;
            *next = next.wrapping_add(1).max(1);
            *next
        };
        self.open.lock().map_err(|_| "busy".to_string())?.insert(id, link);
        Ok(id)
    }

    fn get(&self, id: u32) -> Result<Arc<Link>, String> {
        self.open.lock().map_err(|_| "busy".to_string())?.get(&id).cloned().ok_or_else(|| "The camera's Wi-Fi link is closed.".to_string())
    }

    pub fn write(&self, id: u32, bytes: &[u8], timeout: Duration) -> Result<(), String> {
        let link = self.get(id)?;
        let mut stream = link.writer.lock().map_err(|_| "busy".to_string())?;
        let _ = stream.set_write_timeout(Some(timeout));
        stream.write_all(bytes).map_err(|error| format!("Sending to the camera failed: {error}"))
    }

    /// What has arrived, up to `max` bytes; empty when nothing came within `timeout`. Errors once the camera closed it.
    pub fn read(&self, id: u32, max: usize, timeout: Duration) -> Result<Vec<u8>, String> {
        let link = self.get(id)?;
        let mut stream = link.reader.lock().map_err(|_| "busy".to_string())?;
        let _ = stream.set_read_timeout(Some(timeout.max(Duration::from_millis(1))));
        let mut buffer = vec![0u8; max.max(1)];
        match stream.read(&mut buffer) {
            Ok(0) => Err("The camera closed the Wi-Fi link.".to_string()),
            Ok(count) => { buffer.truncate(count); Ok(buffer) }
            Err(error) if matches!(error.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => Ok(Vec::new()),
            Err(error) => Err(format!("Reading from the camera failed: {error}")),
        }
    }

    pub fn close(&self, id: u32) {
        if let Ok(mut open) = self.open.lock() {
            if let Some(link) = open.remove(&id) {
                if let Ok(stream) = link.writer.lock() { let _ = stream.shutdown(std::net::Shutdown::Both); }
            }
        }
    }

    pub fn close_all(&self) {
        let ids: Vec<u32> = self.open.lock().map(|open| open.keys().copied().collect()).unwrap_or_default();
        for id in ids { self.close(id); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn only_local_network_addresses_are_allowed() {
        for ok in ["192.168.1.1", "10.0.0.5", "172.16.0.9", "169.254.10.1", "127.0.0.1", "fe80::1", "fd00::2"] {
            assert!(is_local_address(&ok.parse().unwrap()), "{ok}");
        }
        for no in ["8.8.8.8", "172.32.0.1", "2001:4860::8888"] {
            assert!(!is_local_address(&no.parse().unwrap()), "{no}");
        }
        let links = Links::default();
        assert!(links.connect("8.8.8.8", PTPIP_PORT, Duration::from_millis(50)).unwrap_err().contains("not on this network"));
        assert!(links.connect("camera.example.com", PTPIP_PORT, Duration::from_millis(50)).is_err());
    }

    #[test]
    fn bytes_go_both_ways_reads_time_out_empty_and_a_closed_camera_is_said() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let camera = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut got = [0u8; 4];
            socket.read_exact(&mut got).unwrap();
            assert_eq!(&got, b"ping");
            socket.write_all(b"pong").unwrap();
            std::thread::sleep(Duration::from_millis(150));
            // The camera goes away.
        });
        let links = Links::default();
        let id = links.connect("127.0.0.1", port, Duration::from_secs(2)).unwrap();
        links.write(id, b"ping", Duration::from_secs(2)).unwrap();
        let mut got = Vec::new();
        while got.len() < 4 { got.extend(links.read(id, 1024, Duration::from_secs(2)).unwrap()); }
        assert_eq!(&got, b"pong");
        assert!(links.read(id, 1024, Duration::from_millis(20)).unwrap().is_empty(), "nothing within the time is an empty read");
        camera.join().unwrap();
        let mut closed = false;
        for _ in 0..50 { if links.read(id, 1024, Duration::from_millis(50)).is_err() { closed = true; break; } }
        assert!(closed, "a camera that closed the link is reported, not read as silence");
        links.close(id);
        assert!(links.write(id, b"x", Duration::from_millis(50)).is_err());
    }
}
