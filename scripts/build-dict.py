# Build Quire's compact offline dictionary from WordNet 3.1.
# Output: public/dict/<letter>.json  {lemma: [[pos, definition, example], ...]}
import json, os, re, sys

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
POS = {'noun': 'noun', 'verb': 'verb', 'adj': 'adjective', 'adv': 'adverb'}
glosses = {}
for p in POS:
    with open(os.path.join(src, 'data.' + p), encoding='utf-8', errors='replace') as f:
        for line in f:
            if line.startswith('  '):
                continue
            head, _, gloss = line.partition(' | ')
            off = head.split(' ', 1)[0]
            gloss = gloss.strip()
            parts = [s.strip() for s in gloss.split(';')]
            defs = [s for s in parts if not s.startswith('"')]
            exs = [s.strip('"') for s in parts if s.startswith('"')]
            glosses[(p, off)] = ('; '.join(defs), exs[0] if exs else '')

words = {}
for p in POS:
    with open(os.path.join(src, 'index.' + p), encoding='utf-8', errors='replace') as f:
        for line in f:
            if line.startswith('  '):
                continue
            t = line.split()
            lemma = t[0]
            if '_' in lemma or any(c.isdigit() for c in lemma):
                continue
            n = int(t[2]); pc = int(t[3])
            offs = t[6 + pc:6 + pc + n]
            ent = words.setdefault(lemma, [])
            for o in offs[:2]:
                d, ex = glosses[(p, o)]
                ent.append([POS[p], d] + ([ex] if ex else []))

shards = {}
for w, e in words.items():
    k = w[0].lower()
    k = k if 'a' <= k <= 'z' else '_'
    shards.setdefault(k, {})[w] = e
total = 0
for k, d in shards.items():
    s = json.dumps(d, separators=(',', ':'), ensure_ascii=False)
    total += len(s)
    with open(os.path.join(out, k + '.json'), 'w', encoding='utf-8') as f:
        f.write(s)
print(len(words), 'words', total // 1024, 'KB')
