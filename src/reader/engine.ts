// The interface the reader UI uses to drive any format.
import type { Position } from '../db';
import type { Snapshotter } from './flip';

export interface TocEntry {
  label: string;
  depth: number;
  pos: Position;
}

export interface SearchHit {
  pos: Position;
  end: number;
  before: string;
  match: string;
  after: string;
  label: string;
}

export interface Engine extends Snapshotter {
  readonly kind: 'reflow' | 'fixed';
  layout(): Promise<void>;
  goTo(pos: Position): Promise<void>;
  /** Move one page; returns false at the start/end of the book. Updates the DOM instantly. */
  step(dir: 1 | -1): Promise<boolean>;
  canStep(dir: 1 | -1): boolean;
  position(): Position;
  progress(): number; // 0..1
  positionAt(fraction: number): Position;
  toc(): TocEntry[];
  chapterLabel(pos?: Position): string;
  search(q: string): SearchHit[] | Promise<SearchHit[]>;
  /** Footer statistics. */
  stats(): { location: number; totalLocations: number; page: number; totalPages: number; charsLeftChapter: number; charsLeftBook: number; charsOnPage: number };
  destroy(): void;
}
