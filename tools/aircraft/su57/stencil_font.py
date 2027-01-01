"""PT Sans Narrow (OFL-1.1) for the Russian stencils: fetched once from the npm registry, checked and turned into a TTF.

Only the asset pipeline needs it; the game ships the finished sheets."""
import base64, hashlib, io, os, tarfile, urllib.request

URL = 'https://registry.npmjs.org/@fontsource/pt-sans-narrow/-/pt-sans-narrow-6.0.0.tgz'
SHA512 = 'BUtr6qyBpE5fbWwsy/QVlIKMhuGZpb921UDhD1fGc9SLPj+5WvpRIv1DQElL+LASt3nnGWaj7DgKh+ZxZDeIkg=='
CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '.cache')


def path():
    out = os.path.join(CACHE, 'ptsansnarrow-700.ttf')
    if os.path.exists(out): return out
    from fontTools.ttLib import TTFont
    from fontTools.merge import Merger
    raw = urllib.request.urlopen(URL, timeout=60).read(); assert base64.b64encode(hashlib.sha512(raw).digest()).decode() == SHA512, 'font package differs from the recorded one'
    os.makedirs(CACHE, exist_ok=True); parts = []
    with tarfile.open(fileobj=io.BytesIO(raw)) as t:
        for sub in ('cyrillic', 'latin'):
            f = TTFont(io.BytesIO(t.extractfile(f'package/files/pt-sans-narrow-{sub}-700-normal.woff2').read())); f.flavor = None
            for tag in ('GPOS', 'GSUB', 'GDEF'):
                if tag in f: del f[tag]
            p = os.path.join(CACHE, f'_{sub}.ttf'); f.save(p); parts.append(p)
    Merger().merge(parts).save(out)
    for p in parts: os.remove(p)
    return out


if __name__ == '__main__': print(path())
