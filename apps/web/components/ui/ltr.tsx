/** A reference, receipt or till: read left to right in either language, and never reordered. */
export function Ltr({ children }: { children: string }) {
  return (
    <bdi dir="ltr" className="ltr">
      {children}
    </bdi>
  );
}
