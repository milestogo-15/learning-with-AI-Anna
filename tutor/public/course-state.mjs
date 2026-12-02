export const numberGroups = [['one-ten', '1–10'], ['teens', '11–19'], ['tens', 'Multiples of ten'], ['compound', 'Other numbers to 100']];

export function cardsInDeck(course, deckId) {
  return course.flashcards.filter(card => card.deck_id === deckId).sort((a, b) => a.display_order - b.display_order);
}

export function deckProgress(course, deckId, previous) {
  const ids = cardsInDeck(course, deckId).map(card => card.id);
  if (previous && Array.isArray(previous.order) && previous.order.every(id => ids.includes(id))) return previous;
  return { cursor: 0, order: ids, known: [], review: [], reviewing: false, revealed: false };
}

export function gradeCard(state, knows) {
  const id = state.order[state.cursor];
  if (!id) return state;
  const known = state.known.filter(card => card !== id);
  const review = state.review.filter(card => card !== id);
  (knows ? known : review).push(id);
  return { ...state, cursor: state.cursor + 1, known, review, revealed: false };
}

export function reviewCards(state) {
  return { ...state, cursor: 0, order: [...state.review], revealed: false, reviewing: true };
}

export function shuffle(items) {
  const words = [...items];
  for (let position = words.length - 1; position > 0; position--) {
    const other = Math.floor(Math.random() * (position + 1));
    [words[position], words[other]] = [words[other], words[position]];
  }
  return words;
}
