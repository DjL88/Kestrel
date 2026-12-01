/**
 * InFlight V3 Share: placing, lining up, copying and typing over the overlay, and the watermark's extras (owner, 1 Dec
 * 2026: "Copy and paste overlays on the canvas. Custom over-type on the actual image. Drag and snap to position align
 * left etc."). British English source; drafts for every full language are in `shareOverlayDrafts.ts`. Labels are 1–3
 * words; tooltips one short line.
 */

export const shareOverlay = {
  // Snapping while dragging
  snapOn: "Snap",
  snapTip: "Snap to the centre, thirds, safe edges and the other overlay. Hold Alt while dragging to place freely.",
  guideCentre: "Centre",
  guideThird: "Third",
  guideSafe: "Safe edge",
  guidePeer: "Other overlay",
  snappedTo: "Snapped: {lines}",

  // Lining up
  lineUp: "Line up",
  lineLeft: "Left",
  lineCentre: "Centre",
  lineRight: "Right",
  lineTop: "Top",
  lineMiddle: "Middle",
  lineBottom: "Bottom",
  lineUpTip: "Line up: {where}",

  // Picking a part on the canvas
  partText: "Text",
  partMark: "Watermark",
  partPicked: "{part} picked: arrows move it, Esc lets go",
  overlayKeysTip: "Drag the text or watermark (T or W picks one, arrows move it). Enter types over the text. Ctrl+C and Ctrl+V copy and paste.",

  // Copy and paste
  copyOverlay: "Copy",
  pasteOverlay: "Paste",
  copyTip: "Copy this shape's text and watermark (Ctrl+C)",
  pasteTip: "Paste the copied text and watermark onto Apply to (Ctrl+V on a shape pastes onto that shape)",
  overlayCopied: "Text and watermark copied",
  overlayPasted: "Pasted. Undo takes it back.",
  pasteNothing: "Copy a shape's text and watermark first",

  // Typing over the text on the photo
  typeOnPhoto: "Type on photo",
  typeOnPhotoTip: "Type straight over the text on the photo. Enter keeps it, Shift+Enter adds a line, Esc cancels.",
  typeBox: "Text on {name}",
  typedNote: "Typed words replace the photo's details, on this photo only",

  // Watermark extras
  markTile: "Repeat across photo",
  markTileHint: "Staggered rows over the whole photo; not dragged",
  markSecondLine: "Second line",
  markClearGround: "Remove plain background",
  markGroundCleared: "Background removed",
  markNoGround: "No plain background found",
  markOwnBadAny: "Use a PNG, SVG or JPEG file.",
};
