const L = [
  '0001101',
  '0011001',
  '0010011',
  '0111101',
  '0100011',
  '0110001',
  '0101111',
  '0111011',
  '0110111',
  '0001011',
];
const R = L.map((p) => [...p].map((b) => (b === '1' ? '0' : '1')).join(''));
const G = R.map((p) => [...p].reverse().join(''));
const PARITY = [
  'LLLLLL',
  'LLGLGG',
  'LLGGLG',
  'LLGGGL',
  'LGLLGG',
  'LGGLLG',
  'LGGGLL',
  'LGLGLG',
  'LGLGGL',
  'LGGLGL',
];

/** EAN-13 / EAN-8 / UPC-A modulsor (1 = sötét); más formátumnál null. */
export function eanModules(code: string): string | null {
  if (!/^\d+$/.test(code)) return null;
  if (code.length === 12) code = `0${code}`;
  if (code.length === 13) {
    const d = [...code].map(Number);
    const par = PARITY[d[0]!]!;
    const left = d
      .slice(1, 7)
      .map((x, i) => (par[i] === 'L' ? L : G)[x])
      .join('');
    const right = d
      .slice(7)
      .map((x) => R[x])
      .join('');
    return `101${left}01010${right}101`;
  }
  if (code.length === 8) {
    const d = [...code].map(Number);
    return `101${d
      .slice(0, 4)
      .map((x) => L[x])
      .join('')}01010${d
      .slice(4)
      .map((x) => R[x])
      .join('')}101`;
  }
  return null;
}

/** A vonalkód képe (EAN/UPC) és száma; más formátumnál csak a szám. */
export function BarcodeView({ code }: { code: string }) {
  const m = eanModules(code);
  return (
    <figure
      className="flex flex-col items-center gap-1 rounded-2xl bg-white p-3 text-black"
      data-testid="barcode-view"
    >
      {m && (
        <svg
          viewBox={`0 0 ${m.length + 18} 50`}
          className="h-16 w-full max-w-64"
          preserveAspectRatio="none"
          role="img"
          aria-label={`Vonalkód: ${code}`}
        >
          {[...m].map((b, i) =>
            b === '1' ? <rect key={i} x={i + 9} y={0} width={1.02} height={50} fill="currentColor" /> : null,
          )}
        </svg>
      )}
      <figcaption className="font-mono text-sm tracking-[0.2em]">{code}</figcaption>
    </figure>
  );
}
