"""Measure rendered scenes: level, crest factor, skewness, octave bands, and a sheet of spectrograms.
usage: sound.py <dir> <out.png> [names]"""
import sys, wave, glob, os
import numpy as np
from PIL import Image, ImageDraw
d, out = sys.argv[1], sys.argv[2]; names = sys.argv[3:] or sorted(os.path.basename(f)[:-4] for f in glob.glob(d + '/*.wav'))
bands = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000]; print('%-8s %6s %6s %5s %5s  ' % ('scene', 'rms', 'peak', 'crest', 'dskew') + ' '.join('%5s' % (b if b < 1000 else '%dk' % (b / 1000)) for b in bands))
tiles = []
for n in names:
    w = wave.open(f'{d}/{n}.wav'); sr = w.getframerate(); x = np.frombuffer(w.readframes(w.getnframes()), '<i2').reshape(-1, 2) / 32768.0; m = x.mean(1); s = m[int(0.5 * sr):] if len(m) > sr else m
    rms = np.sqrt((s ** 2).mean() + 1e-12); f = np.abs(np.fft.rfft(s * np.hanning(len(s)))) ** 2; fr = np.fft.rfftfreq(len(s), 1 / sr); tot = f.sum(); lv = [10 * np.log10(f[(fr > b / 1.414) & (fr < b * 1.414)].sum() / tot + 1e-9) for b in bands]; db = 20 * np.log10(rms)
    print('%-8s %6.1f %6.2f %5.1f %5.2f  ' % (n, db, np.abs(x).max(), 20 * np.log10(np.abs(s).max() / rms), (np.diff(s) ** 3).mean() / (np.diff(s) ** 2).mean() ** 1.5) + ' '.join('%5.0f' % (l + db) for l in lv))
    N = 2048; hop = max(1, (len(m) - N) // 460); S = np.array([np.abs(np.fft.rfft(m[i:i + N] * np.hanning(N))) for i in range(0, len(m) - N, hop)][:460]).T; L = 20 * np.log10(S / (N / 4) + 1e-6); ys = np.geomspace(30, 16000, 200); im = np.array([L[int(y * N / sr)] for y in ys[::-1]]); im = np.clip((im + 100) / 90, 0, 1); rgb = np.stack([np.clip(im * 2.2 - 0.6, 0, 1), np.clip(im * 1.8 - 0.75, 0, 1) ** 1.2, np.clip(np.sin(im * 3.1) * 0.75, 0, 1)], -1); t = Image.new('RGB', (470, 216), (12, 14, 18)); t.paste(Image.fromarray((rgb * 255).astype('uint8')), (5, 14)); dr = ImageDraw.Draw(t); dr.text((6, 1), f'{n}  {len(m) / sr:.0f}s', fill=(230, 230, 230))
    for q in (100, 1000, 10000): yy = 14 + int(200 * (1 - np.log(q / 30) / np.log(16000 / 30))); dr.line((5, yy, 12, yy), fill=(255, 255, 255))
    tiles.append(t)
c = 3; W = Image.new('RGB', (470 * c, 216 * ((len(tiles) + c - 1) // c))); [W.paste(t, (470 * (i % c), 216 * (i // c))) for i, t in enumerate(tiles)]; W.save(out)
