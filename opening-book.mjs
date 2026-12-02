let openingBook;

export function openingPosition(fen) {
  return fen.split(' ', 4).join(' ');
}

export function loadOpeningBook() {
  openingBook ??= fetch(new URL('opening-book.json', import.meta.url)).then((response) => {
    if (!response.ok) throw new Error('The bundled opening book could not load.');
    return response.json();
  });
  return openingBook;
}
