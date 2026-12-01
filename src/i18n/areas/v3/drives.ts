/**
 * Add › "Add your photos" (every way in, last used first) and Settings › Bring your own › Drives (connect Dropbox or
 * OneDrive, read only). British English source; drafts for every full language are in `drivesDrafts.ts`. Product names
 * are never translated.
 */
export const drives = {
  addYourPhotos: "Add your photos",
  addWayFolder: "Open folder",
  addWayDrive: "Open {name}",
  addWayLastUsed: "last used",
  addWayTipPhotos: "Choose photos on this device. They stay where they are.",
  addWayTipFolder: "Open a folder on this device, or a NAS mounted as a drive. Nothing in it is changed.",
  addWayTipDrive: "Choose photos in {name}. Read only: nothing in {name} is changed.",
  addWayConnect: "Connect a drive",
  addWayConnectAnother: "Connect another drive",
  addWayConnectTip: "Opens Settings › Bring your own, where you connect Google Drive, Dropbox or OneDrive.",
  drivesHeading: "Drives",
  drivesNote: "Connect a drive to add photos from it. Read only: InFlight lists and reads photos there, and never changes, moves or deletes anything. The sign-in stays on this device.",
  drivesNotYet: "Not in this build yet: a NAS over the network (WebDAV, SFTP). A NAS mounted as a drive opens with Open folder on Add.",
  driveConnect: "Connect",
  driveDisconnect: "Disconnect",
  driveTipConnect: "Sign in to {name} in its own window. Read only.",
  driveTipDisconnect: "Forget the {name} sign-in on this device. Photos already added stay.",
  driveConnected: "Connected on this device. Open {name} is on Add.",
  driveNotConnected: "Not connected.",
  driveOffline: "You're offline. Connect {name} when you're back online.",
  drivePickerNote: "You choose photos in Google's own window. InFlight sees only the photos you choose.",
  drivePickerHour: "In a browser, Google keeps you signed in for about an hour. Open Google Drive again to carry on.",
  addWayPicking: "Choose photos in the {name} window that opened.",
  addWayPickFailed: "{name} did not open. Allow pop-ups for InFlight, then try again.",
};
