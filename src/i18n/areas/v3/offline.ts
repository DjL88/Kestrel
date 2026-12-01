/**
 * Offline, said calmly (owner, 1 Dec 2026: "Ensure works offline fully. No errors, fail gracefully."). Each line says
 * what needs a connection and what still works here. British English source; drafts for every full language are in
 * `offlineDrafts.ts`. {name} is a service's product name (Dropbox, OneDrive); {host} is where the person's own AI is.
 */
export const offline = {
  offlineSignIn: "You’re offline. Sign in when you’re connected again. Everything else works without an account.",
  offlinePartFailed: "This part could not load. Check your connection, then try again.",
  offlineSource: "You’re offline. Sign in to {name} when you’re connected. Photos on this device work now.",
  offlinePacks: "You’re offline. Downloads wait until you’re connected. The built-in methods work meanwhile.",
  offlineOwnAi: "You’re offline, so {host} cannot be asked. Auto and every slider still work here.",
};
