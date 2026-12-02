export function normalize(value) {
  return value.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}\s]/gu, '').trim().replace(/\s+/g, ' ');
}

export function matches(value, accepted) {
  const answer = normalize(value);
  return Boolean(answer) && accepted.some(candidate => normalize(candidate) === answer);
}

export function nextTurn(drills, index, level, answer, result) {
  const drill = drills[index];
  const exact = Boolean(answer) && matches(answer, [drill.kannada, drill.roman, ...drill.alternatives]);
  const accurate = exact || result?.accurate === true;
  const targetLevel = answer ? Math.max(0, Math.min(2, level + (accurate ? 1 : -1))) : level;
  const nextIndex = Math.min(index + Number(accurate), drills.length - 1);
  return { accurate, level: targetLevel, index: nextIndex, complete: accurate && index === drills.length - 1 };
}

export function updateWord(progress, id, correct, now = Date.now()) {
  const previous = progress[id] ?? { correct: 0, attempts: 0 };
  const streak = correct ? (previous.streak ?? 0) + 1 : 0;
  return {
    ...progress,
    [id]: { correct: previous.correct + Number(correct), attempts: previous.attempts + 1,
      streak, due: now + (correct ? Math.min(7, 2 ** (streak - 1)) * 86_400_000 : 0) },
  };
}
