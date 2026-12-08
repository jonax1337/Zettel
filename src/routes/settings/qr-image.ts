/**
 * The pairing QR code of the server on this PC reaches the page as SVG text from the server. It is shown only as
 * the source of an `<img>`: an image runs no script, whatever the text holds. The text is never put into the page as markup.
 */
export function qrImageSource(svg: string): string {
  const bytes = new TextEncoder().encode(svg);
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}
