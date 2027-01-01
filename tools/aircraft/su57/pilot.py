"""The pilot of the Su-57: the figure of parts_pilot, seated on the steeper Russian seat with both hands on this cockpit's stick
and throttles. Forearms and upper arms are parts of their own, so that the hands stay on the levers when these move."""
import numpy as np
import cockpit as C
import parts_cockpit as PC
from geom import *

# parts_pilot works inside fixed bounds around the eye of the other cockpit: build there, move afterwards
D = C.EYE - np.array([4.200, 0, 1.285])
_old = {n: getattr(PC, n) for n in ('EYE', 'SRP', 'STICK_P', 'THR_P', 'sp')}
PC.EYE, PC.SRP, PC.STICK_P, PC.THR_P, PC.sp = C.EYE - D, C.SRP - D, C.STICK_P - D, C.THR_P - D, lambda x, u, f: C.sp(x, u, f) - D
import parts_pilot as PP
for _n, _v in _old.items(): setattr(PC, _n, _v)

HAND = {'r': C.GRIP + [.003, 0, .086], 'l': C.THR_P + [.022, 0, .172]}
ELBOW = {'r': np.array([4.080, .236, .712]), 'l': np.array([4.298, -.303, .668])}


def joints():
    J = {'pelvis': PP.SRP + PP.S_UP * .085 + PP.S_FW * .115, 'chest': PP.SRP + PP.S_UP * .43 + PP.S_FW * .125, 'neck': PP.SRP + PP.S_UP * .640 + PP.S_FW * .120, 'head': PP.EYE + np.array([.085, 0, .012])}
    for s, n in ((1, 'r'), (-1, 'l')):
        J['sh_' + n] = PP.SRP + PP.S_UP * .545 + PP.S_FW * .105 + PP.S_RT * s * .182; J['hip_' + n] = PP.SRP + PP.S_UP * .070 + PP.S_FW * .105 + PP.S_RT * s * .092
        J['knee_' + n] = np.array([3.742, s * .188, .520]) - D; J['ankle_' + n] = np.array([3.440, s * .176, .182]) - D; J['toe_' + n] = np.array([3.292, s * .172, .256]) - D
        J['hand_' + n] = HAND[n] - D; J['el_' + n] = ELBOW[n] - D
    return J


PP.joints = joints


def moved(buf):
    for a in buf.v: a += D if isinstance(a, np.ndarray) and a.ndim == 2 else 0
    return buf


def arms():
    """Joints the animation needs, station frame."""
    J = joints(); return {n: [(J[k + n] + D).tolist() for k in ('sh_', 'el_', 'hand_')] for n in 'rl'}


def split(v, f, m):
    """Cut the clothed body into trunk, upper arms and forearms; every cut edge gets a round plug so that no gap opens when the arm moves."""
    J = joints(); v = np.asarray(v, float); f = np.asarray(f); c = v[f].mean(1); lab = np.zeros(len(f), int); ps = m == PC.K['suit']
    for i, n in enumerate('rl'):
        sh, el, hd = (J[k + n] for k in ('sh_', 'el_', 'hand_')); a = (el - sh) / np.linalg.norm(el - sh); b = (hd - el) / np.linalg.norm(hd - el); w = a + b; w /= np.linalg.norm(w)
        near = np.minimum(PP.cap(c, sh, el, .075)[0], PP.cap(c, el, hd, .062)[0]) < .012
        fore = near & ps & ((c - el) @ w > 0) & (PP.cap(c, el, hd, .062)[0] < .012); up = near & ps & ~fore & ((c - sh) @ a > .062) & (PP.cap(c, sh, el, .072)[0] < .012); lab[fore] = 2 + 2 * i; lab[up] = 1 + 2 * i
    return lab


def ball(c, r, mat, n=12):
    B = MeshBuf(); t, p = np.linspace(0, np.pi, n), np.linspace(0, 2 * np.pi, 2 * n + 1); B.grid(np.array([[c + r * np.array([np.sin(a) * np.cos(b), np.sin(a) * np.sin(b), np.cos(a)]) for b in p] for a in t]), mat); return B


def build():
    """[(name, buffer, part)] with part None, 'armu_r', 'armf_r', 'armu_l', 'armf_l'; straps and boards are UV meshes."""
    v, f, m = PP.body(); lab = split(v, f, m); J = joints(); out = []
    def piece(k):
        q = f[lab == k]; u, r = np.unique(q, return_inverse=True); B = MeshBuf(); B.v.append(v[u] + 0.0); B.n = len(u); B.f += [tuple(x) for x in r.reshape(-1, 3)]; B.m += list(m[lab == k]); return B
    names = [None, 'armu_r', 'armf_r', 'armu_l', 'armf_l']
    for k, p in enumerate(names): out.append(['body' if not p else p, piece(k), p])
    H = PP.hands()
    for n, h in zip('rl', H): B = MeshBuf(); B.v.append(h[0] + 0.0); B.n = len(h[0]); B.f += [tuple(x) for x in h[1]]; B.m += list(h[2]); out.append(['glove_' + n, B, 'armf_' + n])
    for n in 'rl': out.append(['plug_el_' + n, ball(J['el_' + n], .0495, PC.K['suit']), 'armu_' + n]); out.append(['plug_sh_' + n, ball(lerp(J['sh_' + n], J['el_' + n], .20), .0585, PC.K['suit']), None])
    skin = PP.Skin(v, f); out += [['straps', PP.straps(skin), None], ['kneeboard', PP.kneeboard(), None], ['hoses', PP.hoses(), None]]
    for o in out: moved(o[1])
    return out


def head():
    v, f, m, B, piv = PP.head(); return v + D, f, m, moved(B), piv + D


def preview():
    L = [(n, b) for n, b, _ in build()]; v, f, m, B, p = head(); H = MeshBuf(); H.v.append(v); H.n = len(v); H.f += [tuple(x) for x in f]; H.m += list(m); return L + [('head', H), ('hh', B)]


if __name__ == '__main__':
    import parts_cockpit
    J = joints(); J2 = None
    for n in 'rl': print(n, 'upper arm %.3f forearm %.3f' % (np.linalg.norm(J['sh_' + n] - J['el_' + n]), np.linalg.norm(J['el_' + n] - J['hand_' + n])), 'shoulder', (J['sh_' + n] + D).round(3))
    print('thigh %.3f shin %.3f' % (np.linalg.norm(J['hip_r'] - J['knee_r']), np.linalg.norm(J['knee_r'] - J['ankle_r'])), 'hip', (J['hip_r'] + D).round(3), 'head', (J['head'] + D).round(3))
