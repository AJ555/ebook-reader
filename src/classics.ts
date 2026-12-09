// Public-domain classics bundled with the app (EPUBs from Project Gutenberg,
// stored in /public/classics). All are public domain in the United States.
export interface Classic {
  gid: number;
  title: string;
  author: string;
  year: string;
  blurb: string;
}

export const CLASSICS: Classic[] = [
  { gid: 1342, title: 'Pride and Prejudice', author: 'Jane Austen', year: '1813', blurb: 'Wit, manners and first impressions in Regency England.' },
  { gid: 84, title: 'Frankenstein', author: 'Mary Shelley', year: '1818', blurb: 'A young scientist creates life, and cannot escape it.' },
  { gid: 64317, title: 'The Great Gatsby', author: 'F. Scott Fitzgerald', year: '1925', blurb: 'Wealth, longing and green light across the bay.' },
  { gid: 11, title: "Alice's Adventures in Wonderland", author: 'Lewis Carroll', year: '1865', blurb: 'Down the rabbit hole into glorious nonsense.' },
  { gid: 1661, title: 'The Adventures of Sherlock Holmes', author: 'Arthur Conan Doyle', year: '1892', blurb: 'Twelve cases for the world’s first consulting detective.' },
  { gid: 345, title: 'Dracula', author: 'Bram Stoker', year: '1897', blurb: 'Letters and diaries chart a creeping Gothic dread.' },
  { gid: 2701, title: 'Moby-Dick', author: 'Herman Melville', year: '1851', blurb: 'Call me Ishmael. An obsession hunts the white whale.' },
  { gid: 1260, title: 'Jane Eyre', author: 'Charlotte Brontë', year: '1847', blurb: 'A governess with a fierce sense of self.' },
  { gid: 768, title: 'Wuthering Heights', author: 'Emily Brontë', year: '1847', blurb: 'Love and revenge on the windswept moors.' },
  { gid: 174, title: 'The Picture of Dorian Gray', author: 'Oscar Wilde', year: '1890', blurb: 'A portrait ages so its subject never has to.' },
  { gid: 98, title: 'A Tale of Two Cities', author: 'Charles Dickens', year: '1859', blurb: 'It was the best of times, it was the worst of times.' },
  { gid: 2554, title: 'Crime and Punishment', author: 'Fyodor Dostoevsky', year: '1866', blurb: 'A murder, a conscience, and St. Petersburg in summer.' },
  { gid: 5200, title: 'Metamorphosis', author: 'Franz Kafka', year: '1915', blurb: 'Gregor Samsa wakes up transformed.' },
  { gid: 1513, title: 'Romeo and Juliet', author: 'William Shakespeare', year: '1597', blurb: 'Two households, both alike in dignity.' },
  { gid: 132, title: 'The Art of War', author: 'Sun Tzu', year: '5th c. BC', blurb: 'Timeless strategy in thirteen short chapters.' },
  { gid: 1952, title: 'The Yellow Wallpaper', author: 'Charlotte Perkins Gilman', year: '1892', blurb: 'A short, unsettling story of confinement.' },
];

// Hosts that cannot serve .epub files get the books as base64 JSON (VITE_CLASSICS_JSON=1).
export const classicUrl = (gid: number) =>
  `${import.meta.env.BASE_URL}classics/pg${gid}.${import.meta.env.VITE_CLASSICS_JSON ? 'json' : 'epub'}`;
