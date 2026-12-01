# Shoot tethered: hardware test (owner, real camera)

Tethering is **not verified on a camera** until this test passes on a real body and the results are recorded. The
website stays silent about tethering until then (ROADMAP, 27 Nov). This script is written for a Nikon Z5 II and works
the same way for any Nikon, Canon or Sony body; fill in one results table per camera and connection.

Everything here only reads from the camera. InFlight never deletes, formats or changes anything on it, and the photos
are written once into the folder you choose and never moved.

## Before you start

1. Install an optimised build of `main` (Settings → Build information shows the commit; note it below).
2. Use a fresh, empty folder for the test, for example `D:\Tether test\USB` and `D:\Tether test\WiFi`.
3. A charged battery and a card in the camera. Set the camera to save JPEG + RAW so both are tried.
4. Windows only: run the check below with the camera plugged in and switched on, and paste its output into the results.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\Tether-Check.ps1
```

It lists the camera as Windows sees it and the driver holding it. With Windows' own camera driver (WPD / MTP) in
charge, InFlight's USB link cannot open the camera yet and says so; the result is still worth recording (see
"What we expect on Windows").

## Test A: USB cable

1. Open InFlight. On **Add**, under **Shoot tethered**, press **Try Shoot tethered** (this switches the preview on for
   this computer only).
2. Choose **USB cable**, press **Start shooting**, and choose the empty USB test folder.
3. Take **5 shots**, a second or two apart. Then take a **burst of 5**.
4. Watch: each frame should appear in **Choose**, the newest one shown, and the Jobs bar should read
   "Shoot tethered · *camera name*", then "Frames: *n* · Connected · waiting for the next shot".
5. **Pull the cable** for 10 seconds. Jobs should say "Connection lost: …". Plug it back in, go to **Add** and press
   **Reconnect**. Take **2 more shots**.
6. Press **Stop shooting**. Jobs → Done should say "Shoot tethered ended" with the number of frames and the folder.
7. Check the folder in Explorer or Finder: every frame is there once, nothing is half-written (no `.part` files left),
   and the same files are still on the camera's card.

## Test B: camera Wi-Fi (FTP)

Only if the camera offers FTP upload over its own Wi-Fi.

1. On **Add** › **Shoot tethered**, choose **Camera Wi-Fi (FTP)**. Note the port, user name and password shown.
2. Press **Start shooting** and choose the empty Wi-Fi test folder. The card now shows the **Server** address.
3. On the camera, set up an FTP server profile with that address, port, user name and password, **passive** mode, plain
   FTP (not SFTP or FTPS), and switch on automatic upload.
4. Take **5 shots**. Each should arrive in Choose; Jobs reads "Shoot tethered · Camera Wi-Fi".
5. Walk out of Wi-Fi range for 30 seconds, come back, take **2 more shots**.
6. Press **Stop shooting** and check the folder as in Test A.

## Test C: a maker's own app (folder)

1. Start the maker's tether app (Nikon NX Tether, Canon EOS Utility, Sony Imaging Edge) saving into a test folder.
2. In InFlight choose **A folder**, **Start shooting**, and choose that same folder.
3. Take **5 shots**; each should arrive in Choose once it has finished arriving.

## Test D: Wi-Fi link to the camera (PTP/IP)

The camera's own "connect to a computer" over Wi-Fi: no FTP, no maker app, and no driver question on Windows.

1. On the camera, find its Wi-Fi connection to a computer (on Nikon Z bodies it is in the Network menu; the exact name
   depends on the model and firmware, so note what it is called on yours). Choose either joining your Wi-Fi network,
   or the camera making its own network (then join that network from this computer first).
2. Note the camera's address from its network information (for example 192.168.1.1).
3. In InFlight, **Add** › **Shoot tethered** › **Wi-Fi link to the camera**. Type the address, press **Start shooting**
   and choose an empty folder.
4. If the camera asks whether to accept the computer, accept "InFlight". Record whether it asked, and whether it refused
   with a message about pairing (some Nikon bodies accept only a computer paired once with Nikon's own Wireless
   Transmitter Utility; if so, record that, and do not install anything you were not planning to).
5. Take **5 shots** and a **burst of 5**. Each should arrive in Choose; Jobs reads "Shoot tethered · *camera name*".
6. Walk out of range for 30 seconds: Jobs should say "Connection lost: …". Come back, press **Reconnect**, take
   **2 more shots**.
7. Press **Stop shooting** and check the folder as in Test A.

## Test E: remote control (USB or Wi-Fi link)

With Test A or Test D running, the card on Add shows **Camera**.

1. Note the camera's own aperture, shutter speed, ISO, focus mode and drive mode. Compare with what InFlight shows:
   each should read the same (f/5.6, 1/500 s, ISO 800 …). A value InFlight does not know is shown as the camera's
   own number ("Camera mode 32785"); record those, so they can be named properly.
2. Change the **aperture** and the **ISO** from InFlight. The camera should change to match, and InFlight lists each
   change under "Changed from InFlight". In a mode where the camera decides a setting (aperture in shutter-priority,
   say), InFlight should show it as "Set on the camera just now", not offer it.
3. Press **Undo last camera change** twice: the camera goes back to the ISO and then the aperture it had.
4. Press **Take a picture**: the camera fires once and the frame arrives in Choose.
5. Press **Live view** (Nikon): the camera's live picture shows in InFlight. Press **Stop live view**: the camera's own
   screen comes back.
6. Check that nothing else changed on the camera and that no photo was deleted from the card.

## Test F: Copy to (a camera card, then unplug it)

1. **Settings › Copy to**: switch on **Copy originals (preview)**, keep **From camera cards and tethered cameras**,
   choose a copy folder on this computer (an empty test folder), and optionally a backup folder on another disk.
2. Put the camera's card in the reader. **Add a folder** and choose the card's DCIM folder.
3. Jobs shows **Copying originals** with a count; then a receipt: how many were copied, the folder, and whether
   **the card is safe to format** (only when every photo has a checked copy in every folder).
4. Eject and remove the card. Open several photos in Choose and Edit, including at 100%: they must still open (they
   are read from the copies).
5. Add the same card folder again: the receipt should say the photos were **already there**, with no "(2)" copies.
6. With Test A or D: start Shoot tethered with Copy to on. It should not ask for a folder: frames land in the copy
   folder's project folder.
7. Check the card on the computer: every original is still there, same names, nothing moved or renamed.
8. Backup to a drive: in Copy to, press **Back up to Dropbox** (or OneDrive or Google Drive) and allow InFlight to add
   files when the drive asks. Add a few photos from the card again. The receipt should say the card is safe to format
   only once the drive copies are made too; the files are in the drive's **InFlight copies** folder. Then switch Wi-Fi
   off and add another photo: the receipt should say the backup was not made because the computer is offline, while
   the copy on this computer was made.

## Results (copy one table per camera and connection)

| Item | Result |
| --- | --- |
| Date, tester | |
| InFlight commit (Settings → Build information) | |
| Computer and system (Windows 11 / macOS 15 …) | |
| Camera, firmware | Nikon Z5 II, firmware … |
| Connection | USB / Wi-Fi link (PTP/IP) / camera Wi-Fi (FTP) / folder |
| Tether-Check output (Windows) | |
| Camera found and connected (yes / no, words shown) | |
| Wi-Fi link: did the camera ask to accept InFlight? Any pairing message? | |
| Single shots arrived (of 5), seconds from shutter to Choose | |
| Burst arrived (of 5) | |
| RAW and JPEG both arrived | |
| Newest frame shown in Choose | |
| Jobs said the state in words (what it said) | |
| Disconnect said "Connection lost", Reconnect worked | |
| After reconnect, shots arrived (of 2) | |
| Files in the folder complete, none duplicated, card untouched | |
| Remote control: settings read right, changes and Undo worked, shutter fired, live view (Test E) | |
| Copy to: copied and checked, "safe to format" shown only when true, photos open after the card is removed (Test F) | |
| Anything odd | |
| **PASS / FAIL** | |

Post the filled tables as a comment on the coordination issue (#890) with the build commit. The lead then records the
result; only a PASS on a real body lets the app or the website call that connection verified.

## What we expect on Windows (said plainly)

Windows gives a plugged-in camera to its own camera driver (WPD / MTP), and InFlight's USB link today needs the camera's
USB interface for itself. So on Windows, Test A is expected to stop at "The camera is in use by another app or by the
system's own camera driver" unless a WinUSB driver has been bound to the camera (which also stops Windows' own photo
import for that camera until it is undone). We are **not** asking you to change drivers. Record what happens: it tells
us whether to build the Windows USB link on WPD's own PTP pass-through next. Neither Wi-Fi way (Test B, Test D) has this problem.
On a Mac, quit Photos and Image Capture first; macOS's camera service can still hold the camera, and that is worth
recording too.
