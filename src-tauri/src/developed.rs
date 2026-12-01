//! Developed pictures waiting to be read by the page, a piece at a time.
//!
//! A full-size 16-bit develop is large (272 MB for a 45 MP photo). Sent back as one command response, the Linux app's
//! bridge took about 10 s to hand it to the page, measured on 1 Dec 2026, against 14 s for the develop itself. The page
//! reads it in pieces instead (`take`): the same bytes, in the same order. A picture is let go once its last piece has
//! been read; at most `KEEP` are held, the oldest let go first, so a page that stops reading cannot hold memory for long.

use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;

/// Pictures held at once (the develop pool is at most a few slots).
const KEEP: usize = 4;

#[derive(Default)]
pub struct Developed(Mutex<Held>);

#[derive(Default)]
struct Held { next: u64, pictures: HashMap<u64, (Vec<u8>, usize)>, order: VecDeque<u64> }

impl Developed {
    /// Hold a picture; returns its ticket.
    pub fn put(&self, picture: Vec<u8>) -> u64 {
        let mut held = self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        held.next += 1;
        let ticket = held.next;
        held.pictures.insert(ticket, (picture, 0));
        held.order.push_back(ticket);
        while held.order.len() > KEEP {
            if let Some(oldest) = held.order.pop_front() { held.pictures.remove(&oldest); }
        }
        ticket
    }

    /// The bytes from `offset`, at most `length` of them. Once as many bytes as the picture holds have been read, it goes.
    pub fn take(&self, ticket: u64, offset: usize, length: usize) -> Result<Vec<u8>, String> {
        let mut held = self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let (picture, read) = held.pictures.get_mut(&ticket).ok_or_else(|| "The developed picture is no longer held.".to_string())?;
        if offset >= picture.len() { return Err("The developed picture is shorter than that.".into()); }
        let end = offset.saturating_add(length).min(picture.len());
        let piece = picture[offset..end].to_vec();
        *read += piece.len();
        // Let go once as many bytes as it holds have been read (the page reads each piece once, a few at a time).
        if *read >= picture.len() { held.pictures.remove(&ticket); held.order.retain(|kept| *kept != ticket); }
        Ok(piece)
    }

    /// Let a picture go without reading the rest (the page gave up on it).
    pub fn drop_ticket(&self, ticket: u64) {
        let mut held = self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        held.pictures.remove(&ticket);
        held.order.retain(|kept| *kept != ticket);
    }

    #[cfg(test)]
    fn held(&self) -> usize { self.0.lock().unwrap().pictures.len() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pieces_give_back_the_same_bytes_and_the_last_lets_it_go() {
        let developed = Developed::default();
        let picture: Vec<u8> = (0..1000u32).map(|i| (i % 251) as u8).collect();
        let ticket = developed.put(picture.clone());
        let mut back = Vec::new();
        let mut offset = 0usize;
        // Read out of order, as the page's readers may.
        let mut pieces = Vec::new();
        while offset < picture.len() { pieces.push(offset); offset += 300; }
        pieces.reverse();
        let mut parts = std::collections::BTreeMap::new();
        for at in pieces { parts.insert(at, developed.take(ticket, at, 300).unwrap()); }
        for (_, part) in parts { back.extend(part); }
        assert_eq!(back, picture);
        assert_eq!(developed.held(), 0);
        assert!(developed.take(ticket, 0, 1).is_err());
    }

    #[test]
    fn at_most_keep_pictures_are_held_and_a_dropped_one_goes() {
        let developed = Developed::default();
        let tickets: Vec<u64> = (0..KEEP + 2).map(|i| developed.put(vec![i as u8; 10])).collect();
        assert_eq!(developed.held(), KEEP);
        assert!(developed.take(tickets[0], 0, 1).is_err(), "the oldest was let go");
        let newest = *tickets.last().unwrap();
        developed.drop_ticket(newest);
        assert!(developed.take(newest, 0, 1).is_err());
        assert!(developed.take(tickets[2], 20, 1).is_err(), "past the end");
    }
}
