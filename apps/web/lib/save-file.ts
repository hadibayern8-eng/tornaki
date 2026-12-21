/** Long enough for the browser to have taken the file; some still read the URL after the click. */
const RELEASE_MS = 10_000;

/** Hand a file to the browser's own download. From then on it belongs to the device. */
export function saveFile(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), RELEASE_MS);
}
