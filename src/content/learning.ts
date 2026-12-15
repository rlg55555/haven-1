/**
 * learning.ts — reads the editable text files in this folder:
 *   station-log.txt  (space facts)
 *   quiz.txt         (quiz questions)
 * The `?raw` import means "give me the file's text". Vite bakes it into the game when building.
 */
import logText from './station-log.txt?raw';
import quizText from './quiz.txt?raw';

export interface Fact { tag: string; text: string }
export interface QuizQuestion { question: string; right: string; answers: string[] }

function lines(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.split('|').map((p) => p.trim()));
}

export const FACTS: Fact[] = lines(logText)
  .filter((p) => p.length >= 2)
  .map(([tag, ...rest]) => ({ tag: tag.toLowerCase(), text: rest.join(' | ') }));

/** General facts, unlocked in order by the Research Lab. */
export const LAB_FACTS = FACTS.filter((f) => f.tag === 'fact');

export const QUIZ: QuizQuestion[] = lines(quizText)
  .filter((p) => p.length >= 3)
  .map(([question, right, ...wrong]) => ({ question, right, answers: [right, ...wrong] }));

/** A random fact for an event tag, or undefined if there are none. */
export function factFor(tag: string): Fact | undefined {
  const list = FACTS.filter((f) => f.tag === tag);
  return list.length ? list[Math.floor(Math.random() * list.length)] : undefined;
}

/** A random quiz question with its answers shuffled. */
export function randomQuestion(): QuizQuestion | undefined {
  if (!QUIZ.length) return undefined;
  const q = QUIZ[Math.floor(Math.random() * QUIZ.length)];
  const answers = [...q.answers].sort(() => Math.random() - 0.5);
  return { ...q, answers };
}
