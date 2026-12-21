// Loads a game's pictures. web/art/<game>/manifest.json lists what exists, with anchor points as
// fractions of the picture (for example where the frog's mouth is). A view asks has() for the
// optional pictures and falls back to the basic ones.

export async function loadArt(id) {
  const base = `./art/${id}/`;
  const res = await fetch(base + 'manifest.json');
  if (!res.ok) throw new Error(`The pictures for "${id}" are missing (${res.status}).`);
  const {sprites} = await res.json();
  const art = {};
  await Promise.all(Object.entries(sprites).map(async ([name, s]) => {
    const img = new Image();
    img.src = base + s.file;
    await img.decode();
    art[name] = {img, w: img.naturalWidth, h: img.naturalHeight, size: s.size || null, ...s.anchors};
  }));
  return {...art, has: (name) => name in art};
}
