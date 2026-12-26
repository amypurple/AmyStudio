#!/usr/bin/env python3
"""tinymusic.py: text score -> Tiny Sound music for Amy Studio (ColecoVision, OS7).

  python tools/audio/tinymusic.py score.txt -o music.alexis [--model model.json] [--report report.txt]

One score gives one OS7 sound table holding
  * Tiny Sound patterns (sndtiny_1 / sndtiny_2): 1 byte per step, instruments,
    2-note frame arpeggios, vibrato, delayed vibrato, portamento, falls,
    1-frame chord arpeggios, automatic echo patterns;
  * tone-3 pitch patterns (muted tone 3 clocking the periodic noise = bass);
  * noise patterns (plucked bass envelope + drums made of per-frame noise
    control/attenuation lists), encoded as ordinary OS7 records;
  * `play song` schedules (rows of up to four patterns, a loop point);
  * ordinary effects, written in the os7music.py `effect` syntax (the block
    after the line `effects` is handed to os7music.py unchanged).
Patterns loop by themselves inside a row, so a one-bar drum or chord pattern
costs its bytes once however long the row is, and a pattern can be used by
any number of rows.

SCORE FORMAT ('#' at line start or after a space starts a comment)
  table SndTable
  inst lead atn=2 step=1 vals=5 per=2 first=2 vib=sus
        Tiny instrument: start attenuation, then (vals-1) attenuation steps of
        `step`, the first after `first` frames, the others every `per` frames.
        vib=NAME: instrument used when a note turns to vibrato after a delay.
  bassenv b 0 1*2 2*2 3*2        periodic-noise bass: attenuation per frame
  drum K 5@2 0@0 1@0 2@1 2@3     noise control@attenuation per frame (*n repeats)
  tiny NAME ch=1 tempo=6 [bar=16]
    @lead A4:2 E5:2 A5:4 | A5:6~3 C5+E5:3 - .:2 G5>A5:4 A5\\:2 {A4,C5,E5}:12!6,8,10
        NOTE[:steps]       note (steps-1 holds follow)
        NOTE~[:steps]      vibrato from the start (+-1 quarter tone, 8 frames)
        NOTE:steps~k       delayed vibrato: plain for k steps, then the note is
                           struck again softly with the vib= instrument
        N1+N2[:steps]      arpeggio: the two notes alternate every frame
        N1+N2~             arpeggio with vibrato
        X>Y:steps          portamento: slides from X to Y during the first step
        X\\:steps           fall: the pitch drops and fades (special note)
        {a,b,c}:n!l1,l2    1-frame chord arpeggio for n steps (use tempo=1),
                           attenuation levels l1,l2.. spread over the n steps
        -[:steps]  rest    .[:steps]  hold    @name  instrument    |  bar check
  echo NAME ch=2 of=OTHER delay=3 map=lead:echo,sus:echo2
        the pattern OTHER, `delay` steps later, with other instruments
  pitch NAME step=6 [bar=16]
    A1:4 A2:2 ...          muted tone-3 notes (lengths in steps, sticky)
  noise NAME step=6
    drums K..hS..hK..hS..h
    bass  b.b.b.b.b.b.b.b.
  song NAME barframes=96
    row 2b NoisePat PitchPat Tiny2Pat Tiny1Pat      (2b = 2 bars, 192f = frames)
    mark                                              (loop point)
    loop | stop
  effects
    ... os7music.py effect / inst lines ...
"""
import argparse
import json
import re
from pathlib import Path

import os7music as o7

AREA = {'noise': 0x702B, 'pitch': 0x7035, 'tiny2': 0x703F, 'tiny1': 0x7049}
FX_AREA = {0: 0x7053, 1: 0x705D, 2: 0x7067, 3: 0x7071}

# quarter-tone period table of the Tiny Sound runtime (coleco_tiny_sound.asm)
NOTES = [0x03ff,0x03f8,0x03db,0x03bf,0x03a4,0x0389,0x036f,0x0356,0x033e,0x0327,0x0310,0x02f9,0x02e3,0x02ce,0x02ba,0x02a6,
         0x0293,0x0280,0x026e,0x025c,0x024b,0x023a,0x022a,0x021a,0x020b,0x01fc,0x01ed,0x01df,0x01d1,0x01c4,0x01b7,0x01ab,
         0x019f,0x0193,0x0187,0x017c,0x0171,0x0167,0x015d,0x0153,0x0149,0x0140,0x0137,0x012e,0x0125,0x011d,0x0115,0x010d,
         0x0105,0x00fe,0x00f6,0x00ef,0x00e8,0x00e2,0x00db,0x00d5,0x00cf,0x00c9,0x00c3,0x00be,0x00b8,0x00b3,0x00ae,0x00a9,
         0x00a4,0x00a0,0x009b,0x0097,0x0092,0x008e,0x008a,0x0086,0x0082,0x007f,0x007b,0x0077,0x0074,0x0071,0x006d,0x006a,
         0x0067,0x0064,0x0061,0x005f,0x005c,0x0059,0x0056,0x0054,0x0052,0x0050,0x004d,0x004b,0x0049,0x0047,0x0045,0x0043,
         0x0041,0x003f,0x003d,0x003b,0x0039,0x0038,0x0036,0x0035,0x0033,0x0032,0x0030,0x002f,0x002d,0x002c,0x002b,0x002a,
         0x0029,0x0028,0x0027]
SEMI = {'C': 0, 'C#': 1, 'Db': 1, 'D': 2, 'D#': 3, 'Eb': 3, 'E': 4, 'F': 5, 'F#': 6, 'Gb': 6, 'G': 7, 'G#': 8,
        'Ab': 8, 'A': 9, 'A#': 10, 'Bb': 10, 'B': 11}
NOTE_PAT = r'[A-G][#b]?\d'


class Err(Exception):
    pass


def midi(name):
    m = re.fullmatch(r'([A-G][#b]?)(\d)', name)
    if not m:
        raise Err(f'bad note {name!r}')
    return SEMI[m.group(1)] + 12 * (int(m.group(2)) + 1)


def semi(name):
    """Tiny Sound semitone number 0.. (A2 = 0)"""
    s = midi(name) - 45
    if not 0 <= s <= 56:
        raise Err(f'{name}: outside the Tiny Sound range A2..F7')
    return s


def period(name):
    return NOTES[semi(name) * 2 + 1]


# --------------------------------------------------------------------------
# Tiny patterns
# --------------------------------------------------------------------------
class Tiny:
    def __init__(self, name, ch, tempo, bar):
        self.name, self.ch, self.tempo, self.bar = name, ch, tempo, bar
        self.ev = []           # events
        self.kind = 'tiny%d' % ch
        self.b = None

    def steps(self):
        return sum(e['n'] for e in self.ev if 'n' in e)

    def frames(self):
        return self.steps() * self.tempo


def parse_tiny_tokens(p, toks, where):
    pos = p.steps()
    for t in toks:
        if t == '|':
            if pos % p.bar:
                raise Err(f'{where}: bar line at step {pos} (bar = {p.bar} steps) in {p.name}')
            continue
        if t.startswith('@'):
            p.ev.append(dict(k='inst', name=t[1:]))
            continue
        m = re.fullmatch(r'([-.])(?::(\d+))?', t)
        if m:
            n = int(m.group(2) or 1)
            p.ev.append(dict(k='rest' if m.group(1) == '-' else 'hold', n=n))
            pos += n
            continue
        m = re.fullmatch(r'\{([^}]+)\}:(\d+)!([\d,]+)', t)
        if m:
            n = int(m.group(2))
            p.ev.append(dict(k='fast', notes=m.group(1).split(','), n=n,
                             levels=[int(x) for x in m.group(3).split(',')]))
            pos += n
            continue
        m = re.fullmatch(rf'({NOTE_PAT})>({NOTE_PAT}):(\d+)', t)
        if m:
            n = int(m.group(3))
            p.ev.append(dict(k='slide', a=m.group(1), b=m.group(2), n=n))
            pos += n
            continue
        m = re.fullmatch(rf'({NOTE_PAT})\\(?::(\d+))?', t)
        if m:
            n = int(m.group(2) or 1)
            p.ev.append(dict(k='fall', a=m.group(1), n=n))
            pos += n
            continue
        m = re.fullmatch(rf'({NOTE_PAT})(?:\+({NOTE_PAT}))?(~)?(?::(\d+))?(?:~(\d+))?', t)
        if m:
            n = int(m.group(4) or 1)
            dv = int(m.group(5)) if m.group(5) else 0
            if dv and (dv >= n or m.group(3)):
                raise Err(f'{where}: {t}: delayed vibrato needs 0 < delay < steps')
            p.ev.append(dict(k='note', a=m.group(1), b=m.group(2), vib=bool(m.group(3)), n=n, dv=dv))
            pos += n
            continue
        raise Err(f'{where}: bad token {t!r} in {p.name}')


def note_bytes(a, b, vib):
    c = semi(a) | (0x80 if vib else 0) | (0x40 if b else 0)
    out = [(c + 4) & 255]
    if out[0] in (0, 1, 2, 3, 0xFE, 0xFF):
        raise Err(f'note {a} encodes to a reserved byte')
    if b:
        out.append(semi(b) + 4)
    return out


def encode_tiny(p, insts):
    b, cur = [], None

    def use(name):
        nonlocal cur
        if name not in insts:
            raise Err(f'{p.name}: unknown instrument {name!r}')
        if cur != name:
            i = insts[name]
            b.extend([0x02, i['atn'] << 4, ((i['step'] & 15) << 4) | i['vals'], (i['per'] << 4) | i['first']])
            cur = name
    want = None
    for e in p.ev:
        k = e['k']
        if k == 'inst':
            want = e['name']
        elif k == 'rest':
            b.extend([0x01] + [0x00] * (e['n'] - 1))
        elif k == 'hold':
            b.extend([0x00] * e['n'])
        elif k == 'note':
            if want is None:
                raise Err(f'{p.name}: note before any @instrument')
            use(want)
            if e['dv']:
                b.extend(note_bytes(e['a'], e['b'], False) + [0] * (e['dv'] - 1))
                v = insts[want].get('vib')
                if not v:
                    raise Err(f'{p.name}: instrument {want} has no vib= partner for delayed vibrato')
                use(v)
                b.extend(note_bytes(e['a'], e['b'], True) + [0] * (e['n'] - e['dv'] - 1))
            else:
                b.extend(note_bytes(e['a'], e['b'], e['vib']) + [0] * (e['n'] - 1))
        elif k == 'slide':
            if want is None:
                raise Err(f'{p.name}: slide before any @instrument')
            if e['n'] < 2:
                raise Err(f'{p.name}: a slide needs at least 2 steps')
            pa, pb = period(e['a']), period(e['b'])
            ticks = p.tempo - 1
            fs = round((pb - pa) / ticks)
            if fs == 0 or not -128 <= fs <= 127:
                raise Err(f'{p.name}: slide {e["a"]}>{e["b"]} needs a step of {fs}')
            start = pb - fs * ticks
            if not 1 <= start <= 1023 or ticks + 3 > 255:
                raise Err(f'{p.name}: portamento exceeds the OS7 period or duration range')
            atn = min(15, insts[want]['atn'] + 1)
            b.extend([0x03, start & 255, (atn << 4) | (start >> 8), ticks + 3, 0x11, fs & 255, 0x00, 0x00])
            use(want)
            b.extend(note_bytes(e['b'], None, False) + [0] * (e['n'] - 2))
        elif k == 'fall':
            if want is None:
                raise Err(f'{p.name}: fall before any @instrument')
            pa = period(e['a'])
            ticks = e['n'] * p.tempo
            fs = max(1, pa // 48)
            if pa + fs * ticks > 1023:
                raise Err(f'{p.name}: fall from {e["a"]} leaves the period range')
            atn = min(15, insts[want]['atn'] + 1)
            b.extend([0x03, pa & 255, (atn << 4) | (pa >> 8), min(255, ticks + 3), 0x11, fs, 0x1A, 0x22])
            b.extend([0] * (e['n'] - 1))
        elif k == 'fast':
            lv, n = e['levels'], e['n']
            codes = [semi(x) + 4 for x in e['notes']]
            for i in range(n):
                seg = i * len(lv) // n
                if i == 0 or seg != (i - 1) * len(lv) // n:
                    b.extend([0x02, lv[seg] << 4, 0x00, 0x00])
                    cur = None
                b.append(codes[i % len(codes)])
    b.append(0xFF)
    p.b = b
    return b


def make_echo(src, name, ch, delay, mp):
    p = Tiny(name, ch, src.tempo, src.bar)
    total = src.steps()
    ev = [dict(k='rest', n=delay)] if delay else []
    left = total - delay
    for e in src.ev:
        e = dict(e)
        if e['k'] == 'inst':
            e['name'] = mp.get(e['name'], e['name'])
            ev.append(e)
            continue
        if left <= 0:
            break
        if e['n'] > left:
            e['n'] = left
            if e['k'] == 'note' and e.get('dv', 0) >= e['n']:
                e['dv'] = 0
            if e['k'] == 'slide' and e['n'] < 2:
                e = dict(k='note', a=e['b'], b=None, vib=False, n=e['n'], dv=0)
        left -= e['n']
        ev.append(e)
    p.ev = ev
    return p


# --- frame model of the Tiny Sound runtime (for checks against the real BIOS)
def sim_tiny(b, tempo, nframes):
    """per frame (atn, tuple of periods the runtime may output this frame)"""
    out = []
    ptr, cnt = 0, 0
    atn, sw8, sw9 = 15, 0, 0
    inst = (0, 0, 0)
    per = (0,)
    swp = None      # [period, nlen, fps, fstep]

    def tick():
        nonlocal atn, sw8, sw9, swp, per
        if sw8:
            v = ((sw9 & 15) - 1) & 15
            sw9 = (sw9 & 0xF0) | v
            if v == 0:
                sw9 |= sw9 >> 4
                n = ((sw8 & 15) - 1) & 15
                sw8 = (sw8 & 0xF0) | n
                if n == 0:
                    sw8 = 0
                else:
                    atn = (atn + (sw8 >> 4)) & 15
        if swp:
            v = ((swp[2] & 15) - 1) & 15
            swp[2] = (swp[2] & 0xF0) | v
            if v == 0:
                swp[2] |= swp[2] >> 4
                swp[1] = (swp[1] - 1) & 255
                if swp[1]:
                    fs = swp[3] - 256 if swp[3] > 127 else swp[3]
                    swp[0] = (swp[0] + fs) & 1023
            per = (swp[0],)

    for f in range(nframes):
        if cnt:
            cnt -= 1
            tick()
        else:
            cnt = tempo - 1
            while True:
                c = b[ptr]
                ptr += 1
                if c == 0:
                    tick()
                    break
                if c == 0xFF:
                    ptr = 0
                    continue
                if c == 1:
                    atn, sw8, swp = 15, 0, None
                    break
                if c == 2:
                    inst = tuple(b[ptr:ptr + 3])
                    ptr += 3
                    continue
                if c == 3:
                    r = b[ptr:ptr + 7]
                    ptr += 7
                    atn = r[1] >> 4
                    swp = [r[0] | (r[1] & 3) << 8, r[2], r[3], r[4]]
                    sw8, sw9 = r[5], r[6]
                    per = (swp[0],)
                    break
                x = c - 4
                vib = x >> 7
                i1 = (x & 0x3F) * 2 + 1
                i2 = i1
                if x & 0x40:
                    i2 = ((b[ptr] - 4) & 0x3F) * 2 + 1
                    ptr += 1
                idx = sorted(set([i1, i2] + ([i1 - 1, i1 + 1, i2 - 1, i2 + 1] if vib else [])))
                per = tuple(NOTES[i] for i in idx)
                swp = None
                atn = inst[0] >> 4
                sw8, sw9 = inst[1], inst[2]
                break
        out.append((atn, per))
    return out


# --------------------------------------------------------------------------
# tone-3 pitch and noise patterns (ordinary OS7 records)
# --------------------------------------------------------------------------
class Pitch:
    kind = 'pitch'

    def __init__(self, name, step, bar):
        self.name, self.step, self.bar, self.notes, self.b = name, step, bar, [], None

    def frames(self):
        return sum(n for _, n in self.notes) * self.step

    def encode(self):
        b, last = [], None
        for nm, n in self.notes:
            N = o7.bass_n(nm)
            fr = n * self.step
            if last is not None and last[1] == N and b[last[0] + 3] + fr <= 255:
                b[last[0] + 3] += fr
                continue
            while fr > 0:
                k = min(fr, 255)
                last = (len(b), N)
                b += [0xC0, N & 255, 0xF0 | (N >> 8), k]
                fr -= k
        b.append(0xD8)
        self.b = b
        return b

    def sim(self, nframes):
        seq = []
        for nm, n in self.notes:
            seq += [o7.bass_n(nm)] * (n * self.step)
        return [seq[f % len(seq)] for f in range(nframes)]


class Noise:
    kind = 'noise'

    def __init__(self, name, step):
        self.name, self.step, self.drums, self.bass, self.b = name, step, '', '', None

    def frames(self):
        return max(len(self.drums), len(self.bass)) * self.step

    def build(self, drums, benv):
        L = self.frames()
        fr = [(None, 15)] * L
        for i, c in enumerate(self.bass):
            if c == '.':
                continue
            if c != '-' and c not in benv:
                raise Err(f'{self.name}: unknown bass envelope {c!r}')
            # a new pluck (or a stop '-') ends the previous one
            for f in range(i * self.step, L):
                fr[f] = (None, 15)
            if c in benv:
                for k, a in enumerate(benv[c]):
                    f = i * self.step + k
                    if f < L:
                        fr[f] = (3, a) if a < 15 else (None, 15)
        for i, c in enumerate(self.drums):
            if c == '.':
                continue
            if c not in drums:
                raise Err(f'{self.name}: unknown drum {c!r}')
            for k, (ctrl, a) in enumerate(drums[c]):
                f = i * self.step + k
                if f < L:
                    fr[f] = (ctrl, a)
        self.fr = fr
        return fr

    def encode(self):
        fr = self.fr
        L = len(fr)
        # runs of equal (ctrl, atn); silence takes the control of what is around it
        runs = []
        for c, a in fr:
            if runs and runs[-1][0] == c and runs[-1][1] == a:
                runs[-1][2] += 1
            else:
                runs.append([c, a, 1])
        b, i = [], 0
        while i < len(runs):
            c, a, n = runs[i]
            if a == 15:
                while n > 0:
                    k = min(n, 31)
                    b.append(0x20 | k)
                    n -= k
                i += 1
                continue
            # try an attenuation sweep over the following runs
            m, s, per = 0, 0, 0
            if n <= 15:
                j = i + 1
                while j < len(runs) and m < 14:
                    c2, a2, n2 = runs[j]
                    if not (c2 == c or (a2 == 15 and c2 is None)):
                        break
                    prev = runs[j - 1][1]
                    if m == 0:
                        s = a2 - prev
                        if s == 0 or not -8 <= s <= 7:
                            break
                    elif a2 - prev != s:
                        break
                    # the run before this one (if not the first) must last `per`
                    if m == 1:
                        per = runs[j - 1][2]
                        if per > 15:
                            break
                    elif m > 1 and runs[j - 1][2] != per:
                        break
                    m += 1
                    j += 1
                # the last run taken is the held value: any length; but if it is
                # followed by more of the same slope with a different length it was cut right
            if m >= 1:
                tot = sum(r[2] for r in runs[i:i + m + 1])
                if tot <= 255:
                    if m == 1:
                        per = min(15, max(1, runs[i + 1][2]))
                    b += [0x02, (a << 4) | c, tot, ((s & 15) << 4) | (m + 1), (per << 4) | n]
                    i += m + 1
                    continue
            while n > 0:
                k = min(n, 255)
                b += [0x00, 0x00, (a << 4) | c, k]
                n -= k
            i += 1
        b.append(0x18)
        self.b = b
        return b

    def sim(self, nframes):
        L = len(self.fr)
        return [self.fr[f % L] for f in range(nframes)]


def parse_frames_list(toks, with_ctrl, where):
    out = []
    for t in toks:
        m = re.fullmatch(r'(?:(\d)@)?(\d+)(?:\*(\d+))?', t)
        if not m or bool(m.group(1)) != with_ctrl:
            raise Err(f'{where}: bad envelope term {t!r}')
        a = int(m.group(2))
        control = int(m.group(1)) if with_ctrl else None
        count = int(m.group(3) or 1)
        if a > 15:
            raise Err(f'{where}: attenuation {a}')
        if control is not None and control > 7:
            raise Err(f'{where}: noise control outside 0..7')
        if count < 1 or len(out) + count > 65535:
            raise Err(f'{where}: envelope must last 1..65535 frames')
        v = (control, a) if with_ctrl else a
        out += [v] * count
    if not out:
        raise Err(f'{where}: an envelope needs at least one frame')
    return out


# --------------------------------------------------------------------------
# score
# --------------------------------------------------------------------------
def kv(toks, where):
    d = {}
    for t in toks:
        if '=' not in t:
            raise Err(f'{where}: expected key=value, got {t!r}')
        k, v = t.split('=', 1)
        if k in d:
            raise Err(f'{where}: repeated option {k!r}')
        d[k] = v
    return d


def validate_pattern(p):
    if isinstance(p, Tiny):
        if p.ch not in (1, 2) or not 1 <= p.tempo <= 255 or p.bar < 1:
            raise Err(f'{p.name}: use ch=1 or 2, tempo=1..255 and a positive bar length')
        for event in p.ev:
            if 'n' in event and not 1 <= event['n'] <= 65535:
                raise Err(f'{p.name}: note, rest and hold durations must be 1..65535 steps')
            if event['k'] == 'slide' and p.tempo < 2:
                raise Err(f'{p.name}: portamento needs at least two frames per step')
            if event['k'] == 'note' and not 0 <= event['dv'] < event['n']:
                raise Err(f'{p.name}: delayed vibrato must begin before the note ends')
            if event['k'] == 'fast' and (
                p.tempo != 1 or len(event['levels']) > event['n']
                or any(not 0 <= level <= 15 for level in event['levels'])
            ):
                raise Err(f'{p.name}: a frame chord requires tempo=1 and up to one 0..15 level per step')
    elif not 1 <= p.step <= 255 or (isinstance(p, Pitch) and p.bar < 1):
        raise Err(f'{p.name}: use step=1..255 and a positive bar length')
    if isinstance(p, Pitch) and any(steps < 1 for _, steps in p.notes):
        raise Err(f'{p.name}: pitch notes must last at least one step')
    if not 1 <= p.frames() <= 65535:
        raise Err(f'{p.name}: a pattern must last 1..65535 frames')


def parse(text, fname):
    sc = dict(table='SndTable', insts={}, drums={}, benv={}, pats={}, order=[], songs=[], fx_text='')
    cur, cur_song = None, None
    lines = text.split('\n')
    for ln, raw in enumerate(lines, 1):
        where = f'{fname}:{ln}'
        if raw.strip() == 'effects':
            sc['fx_text'] = '\n'.join(lines[ln:])
            break
        line = re.sub(r'(^|\s)#.*$', '', raw).rstrip()
        if not line.strip():
            continue
        tok = line.split()
        indented = raw[:1] in ' \t'
        if indented and cur_song is not None:
            if tok[0] == 'row':
                if len(tok) < 3:
                    raise Err(f'{where}: row needs a duration and at least one pattern')
                cur_song['rows'].append(dict(k='row', dur=tok[1], pats=tok[2:], where=where))
            elif tok[0] in ('mark', 'loop', 'stop'):
                cur_song['rows'].append(dict(k=tok[0]))
            else:
                raise Err(f'{where}: unknown song line {tok[0]!r}')
            continue
        if indented and cur is not None:
            if isinstance(cur, Tiny):
                parse_tiny_tokens(cur, tok, where)
            elif isinstance(cur, Pitch):
                ln_ = cur.notes[-1][1] if cur.notes else 1
                for t in tok:
                    if t == '|':
                        if sum(n for _, n in cur.notes) % cur.bar:
                            raise Err(f'{where}: bar line off the bar in {cur.name}')
                        continue
                    m = re.fullmatch(rf'({NOTE_PAT})(?::(\d+))?', t)
                    if not m:
                        raise Err(f'{where}: bad pitch token {t!r}')
                    ln_ = int(m.group(2)) if m.group(2) else ln_
                    cur.notes.append((m.group(1), ln_))
            elif isinstance(cur, Noise):
                if tok[0] == 'drums':
                    cur.drums += ''.join(tok[1:]).replace('|', '')
                elif tok[0] == 'bass':
                    cur.bass += ''.join(tok[1:]).replace('|', '')
                else:
                    raise Err(f'{where}: noise lanes are drums / bass')
            continue
        cur, cur_song = None, None
        d = tok[0]
        if len(tok) < 2:
            raise Err(f'{where}: {d} requires a name')
        if d not in ('bassenv', 'drum') and not re.fullmatch(r'[A-Za-z_]\w*', tok[1], re.ASCII):
            raise Err(f'{where}: invalid name {tok[1]!r}')
        if d == 'table':
            sc['table'] = tok[1]
        elif d == 'inst':
            if tok[1] in sc['insts']:
                raise Err(f'{where}: instrument {tok[1]} defined twice')
            o = kv(tok[2:], where)
            i = dict(atn=int(o['atn']), step=int(o.get('step', 0)), vals=int(o.get('vals', 0)),
                     per=int(o.get('per', 0)), first=int(o.get('first', 0)), vib=o.get('vib'))
            for k in ('atn', 'vals', 'per', 'first'):
                if not 0 <= i[k] <= 15:
                    raise Err(f'{where}: {k} outside 0..15')
            if not -8 <= i['step'] <= 7:
                raise Err(f'{where}: step outside -8..7')
            sc['insts'][tok[1]] = i
        elif d == 'bassenv':
            if len(tok[1]) != 1 or tok[1] in '.-' or tok[1] in sc['benv']:
                raise Err(f'{where}: bass envelope must use a unique one-character code')
            sc['benv'][tok[1]] = parse_frames_list(tok[2:], False, where)
        elif d == 'drum':
            if len(tok[1]) != 1 or tok[1] in '.-' or tok[1] in sc['drums']:
                raise Err(f'{where}: drum must use a unique one-character code')
            sc['drums'][tok[1]] = parse_frames_list(tok[2:], True, where)
        elif d == 'tiny':
            o = kv(tok[2:], where)
            cur = Tiny(tok[1], int(o.get('ch', 1)), int(o.get('tempo', 6)), int(o.get('bar', 16)))
            if cur.bar < 1:
                raise Err(f'{where}: bar must be positive')
        elif d == 'echo':
            if tok[1] in sc['pats']:
                raise Err(f'{where}: pattern {tok[1]} defined twice')
            o = kv(tok[2:], where)
            mp = dict(x.split(':') for x in o.get('map', '').split(',') if x)
            cur = ('echo', tok[1], int(o.get('ch', 2)), o['of'], int(o.get('delay', 3)), mp)
            sc['pats'][tok[1]] = cur
            sc['order'].append(tok[1])
            cur = None
            continue
        elif d == 'pitch':
            o = kv(tok[2:], where)
            cur = Pitch(tok[1], int(o.get('step', 6)), int(o.get('bar', 16)))
            if cur.bar < 1:
                raise Err(f'{where}: bar must be positive')
        elif d == 'noise':
            o = kv(tok[2:], where)
            cur = Noise(tok[1], int(o.get('step', 6)))
        elif d == 'song':
            o = kv(tok[2:], where)
            cur_song = dict(name=tok[1], barframes=int(o.get('barframes', 96)), rows=[])
            sc['songs'].append(cur_song)
        else:
            raise Err(f'{where}: unknown directive {d!r}')
        if cur is not None:
            if cur.name in sc['pats']:
                raise Err(f'{where}: pattern {cur.name} defined twice')
            sc['pats'][cur.name] = cur
            sc['order'].append(cur.name)
    return sc


def build(sc):
    pats = sc['pats']
    for name in sc['order']:
        p = pats[name]
        if isinstance(p, tuple):
            _, nm, ch, of, delay, mp = p
            if of not in pats or not isinstance(pats[of], Tiny):
                raise Err(f'echo {nm}: no tiny pattern {of}')
            if not 0 <= delay < pats[of].steps():
                raise Err(f'echo {nm}: delay must be smaller than the source pattern')
            p = pats[name] = make_echo(pats[of], nm, ch, delay, mp)
        validate_pattern(p)
        if isinstance(p, Tiny):
            encode_tiny(p, sc['insts'])
        elif isinstance(p, Pitch):
            p.encode()
        else:
            p.build(sc['drums'], sc['benv'])
            p.encode()
    # only patterns used by a song get a table entry
    used = []
    for s in sc['songs']:
        for r in s['rows']:
            if r['k'] == 'row':
                for n in r['pats']:
                    if n not in pats:
                        raise Err(f'{r["where"]}: unknown pattern {n}')
                    if n not in used:
                        used.append(n)
    entries = []   # (const, label, area, bytes, role, pattern)
    for n in used:
        p = pats[n]
        if isinstance(p, Tiny):
            hdr = [0x44 if p.ch == 1 else 0x84, ('dw', 'sndtiny_%d' % p.ch), p.tempo]
            entries.append((None, 'Mp' + n, AREA[p.kind], hdr + p.b, 'music', p))
        else:
            entries.append((None, 'Mp' + n, AREA[p.kind], p.b, 'music', p))
    ids = {n: i + 1 for i, n in enumerate(used)}
    # effects through os7music
    if sc['fx_text'].strip():
        fsc = o7.parse('layout noisebass\n' + sc['fx_text'], 'effects')
        for f in fsc.effects:
            st = o7.build_effect(fsc, f)
            entries.append((f['const'] or 'Snd' + f['name'], f['label'] or 'Sfx' + f['name'],
                            FX_AREA[f['ch']], st.b, 'effect', st))
    # songs
    songs = []
    if not sc['songs']:
        raise Err('the score must declare at least one song')
    for s in sc['songs']:
        rows, t, mark, end = [], 0, 0, 'loop'
        for index, r in enumerate(s['rows']):
            if r['k'] == 'mark':
                mark = len(rows)
            elif r['k'] in ('loop', 'stop'):
                if index != len(s['rows']) - 1:
                    raise Err(f'{s["name"]}: {r["k"]} must be the final song directive')
                end = r['k']
            else:
                m = re.fullmatch(r'(\d+)([bf])', r['dur'])
                if not m:
                    raise Err(f'{r["where"]}: row length like 2b or 192f')
                fr = int(m.group(1)) * (s['barframes'] if m.group(2) == 'b' else 1)
                if not 1 <= fr <= 32767:
                    raise Err(f'{r["where"]}: row length must be 1..32767 frames')
                ps = [pats[n] for n in r['pats']]
                kinds = [p.kind for p in ps]
                if len(set(kinds)) != len(kinds) or not 1 <= len(ps) <= 4:
                    raise Err(f'{r["where"]}: a row takes 1 to 4 patterns on different channels')
                for p in ps:
                    if fr % p.frames():
                        raise Err(f'{r["where"]}: {p.name} lasts {p.frames()} frames, the row {fr}')
                rows.append(dict(start=t, frames=fr, pats=r['pats']))
                t += fr
        if not rows or mark >= len(rows):
            raise Err(f'{s["name"]}: a song needs at least one row and a loop mark before a row')
        songs.append(dict(name=s['name'], rows=rows, mark=mark, end=end, total=t))
    stop_id = None
    if any(song['end'] == 'stop' for song in songs):
        # A zero schedule word stops starting rows. Starting a silent row
        # first releases the music areas, including looping Tiny streams.
        entries.append((None, 'AMY_TINY_SCORE_STOP_ENTRY', AREA['noise'], [0x21, 0x10], 'stop', None))
        stop_id = len(entries)
    if len(entries) > 61:
        # OS7 reserves 62 for a running special effect and 63 for a free area.
        raise Err(f'{len(entries)} sound table entries: OS7 can play indexes 1..61 only')
    names = [sc['table'], 'SndAreas']
    for constant, label, _area, _bytes, role, _pattern in entries:
        names.append(label)
        if role != 'stop':
            names.append(constant or 'Pat' + label[2:])
    for song in songs:
        name = song['name']
        names.extend([name, name + 'Frames'])
        if song['end'] == 'loop':
            names.append(name + 'Loop')
    seen = set()
    for name in names:
        if not re.fullmatch(r'[A-Za-z_]\w*', name, re.ASCII) or name.lower() in seen:
            raise Err(f'invalid or duplicate generated Amy symbol {name!r}')
        seen.add(name.lower())
    return entries, ids, songs, stop_id


def song_bytes(s, ids, stop_id):
    out = []
    for i, r in enumerate(s['rows']):
        if i == s['mark'] and s['end'] == 'loop':
            out.append(f"{s['name']}Loop:")
        out.append(f"    dw {r['frames']}")
        b = [ids[n] for n in r['pats']]
        b[0] |= (len(b) - 1) << 6
        out.append('    db ' + ','.join('$%02X' % x for x in b))
    size = sum(2 + len(r['pats']) for r in s['rows']) + 2
    if s['end'] == 'loop':
        out.append(f"    dw {s['name']}Loop")
    else:
        out.extend(['    dw 1', f'    db ${stop_id:02X}', '    dw 0'])
        size += 3
    return out, size


def model(s, pats, loops=3):
    """per frame [a1, a2, a3, an, ctrl, p3, [p1 options], [p2 options]] over the
    song once plus `loops`-1 more passes of the looped part.  The first row is
    one frame short: `play song` runs in the main program, and the NMI of that
    same frame already counts the row down (rows started by the NMI are exact)."""
    rows = [dict(r) for r in s['rows']]
    rows[0]['frames'] -= 1
    if s['end'] == 'loop':
        rows += s['rows'][s['mark']:] * (loops - 1)
    out = []
    for r in rows:
        n = r['frames']
        st = [[15, 15, 15, 15, None, None, [], []] for _ in range(n)]
        for nm in r['pats']:
            p = pats[nm]
            if isinstance(p, Tiny):
                for f, (a, per) in enumerate(sim_tiny(p.b, p.tempo, n)):
                    st[f][p.ch - 1] = a
                    st[f][5 + p.ch] = list(per)
            elif isinstance(p, Pitch):
                for f, N in enumerate(p.sim(n)):
                    st[f][5] = N
            else:
                for f, (c, a) in enumerate(p.sim(n)):
                    st[f][3], st[f][4] = a, c
        out += st
    return out


def main():
    ap = argparse.ArgumentParser(description='Compile a Tiny Sound text score to Amy source.')
    ap.add_argument('score', help='UTF-8 text score')
    ap.add_argument('-o', '--out', help='generated Amy source file')
    ap.add_argument('--model', help='JSON schedule and predicted per-frame sound state')
    ap.add_argument('--report', help='text report with sound area usage and byte counts')
    a = ap.parse_args()
    score_path = Path(a.score)
    try:
        paths = [Path(p).resolve() for p in (a.score, a.out, a.model, a.report) if p]
        if len(set(paths)) != len(paths):
            raise Err('the score and output files must use distinct paths')
        sc = parse(score_path.read_text(encoding='utf-8-sig'), score_path.name)
        entries, ids, songs, stop_id = build(sc)
    except (Err, o7.ScoreError, OSError, ValueError, KeyError, IndexError) as e:
        ap.exit(2, f'error: {e}\n')
    areas = 1 + (max(entry[2] for entry in entries) - AREA['noise']) // 10
    pats = sc['pats']
    rep = []
    asm = [sc['table'] + ':']
    for c, label, area, b, role, p in entries:
        asm.append(f'    dw {label},${area:04X}')
    asm.append('    dw 0')
    size_of = {}
    for c, label, area, b, role, p in entries:
        asm.append(label + ':')
        row = []
        n = 0
        for x in b:
            if isinstance(x, tuple):
                if row:
                    asm.append('    db ' + ','.join('$%02X' % v for v in row))
                    row = []
                asm.append('    dw ' + x[1])
                n += 2
            else:
                row.append(x)
                n += 1
                if len(row) == 16:
                    asm.append('    db ' + ','.join('$%02X' % v for v in row))
                    row = []
        if row:
            asm.append('    db ' + ','.join('$%02X' % v for v in row))
        size_of[label] = n
    total = 4 * len(entries) + 2 + sum(size_of.values())
    song_sizes = {}
    for s in songs:
        asm.append(s['name'] + ':')
        lines, n = song_bytes(s, ids, stop_id)
        asm += lines
        song_sizes[s['name']] = n
        total += n
    rep.append(f"sound table {sc['table']}: {len(entries)} entries (usable OS7 indexes: 1..61), {areas} areas, {total} bytes in all")
    for s in songs:
        used = []
        for r in s['rows']:
            for n in r['pats']:
                if n not in used:
                    used.append(n)
        nb = sum(size_of['Mp' + n] + 4 for n in used) + song_sizes[s['name']]
        by = {}
        for n in used:
            by[pats[n].kind] = by.get(pats[n].kind, 0) + size_of['Mp' + n] + 4
        lp = s['rows'][s['mark']]['start']
        schedule_end = (f"loop point at frame {lp} (loop {(s['total'] - lp) / 59.92:.2f} s)"
                        if s['end'] == 'loop' else "finite schedule")
        rep.append(f"song {s['name']}: {s['total']} frames = {s['total'] / 59.92:.2f} s NTSC, {schedule_end}, "
                   f"{len(s['rows'])} rows, {len(used)} patterns, {nb} bytes "
                   f"(schedule {song_sizes[s['name']]}, " + ', '.join(f'{k} {v}' for k, v in sorted(by.items())) + ')')
        s['bytes'] = nb
    for i, (c, label, area, b, role, p) in enumerate(entries):
        extra = ''
        if role == 'music':
            extra = f'{p.frames():5d} frames'
        elif role == 'effect':
            extra = f'{p.t:5d} frames'
        rep.append(f"  {i + 1:2d} {c or '-':14s} {label:18s} ${area:04X} {role:6s} {size_of[label]:4d} bytes {extra}")
    fxb = sum(size_of[e[1]] + 4 for e in entries if e[4] == 'effect')
    rep.append(f"effects: {fxb} bytes")
    if a.out:
        with open(a.out, 'w', encoding='utf-8') as f:
            f.write(f"' generated by tools/audio/tinymusic.py from {score_path.name}\n")
            f.write(f"' use: set sound table {sc['table']} areas SndAreas\n")
            for s in songs:
                f.write(f"'      play song {s['name']}      (stop with: stop song)\n")
            for r in rep:
                f.write("' " + r + '\n')
            for i, (c, *_r) in enumerate(entries):
                if c:
                    f.write(f'const {c} = {i + 1}\n')
            f.write(f'const SndAreas = {areas}\n')
            f.write("' pattern numbers (only needed to audition one pattern alone with play sound)\n")
            for i, (c, label, _area, _bytes, role, _pattern) in enumerate(entries):
                if not c and role == 'music':
                    f.write(f'const Pat{label[2:]} = {i + 1}\n')
            for s in songs:
                f.write(f"const {s['name']}Frames = {s['total']}\n")
            f.write('\nasm {\n' + '\n'.join(asm) + '\n}\n')
    if a.report:
        Path(a.report).write_text('\n'.join(rep) + '\n', encoding='utf-8')
    if a.model:
        md = {}
        for s in songs:
            lp = s['rows'][s['mark']]['start'] if s['end'] == 'loop' else None
            md[s['name']] = dict(total=s['total'], loop_start=lp, bytes=s['bytes'],
                                 rows=[dict(start=r['start'], frames=r['frames'], pats=r['pats']) for r in s['rows']],
                                 frames=model(s, pats))
        md['_ids'] = ids
        md['_table'] = {str(i + 1): e[2] for i, e in enumerate(entries)}
        md['_fx'] = {e[0]: dict(id=i + 1, area=e[2], frames=e[5].t, ch=e[5].ch, bytes=size_of[e[1]])
                     for i, e in enumerate(entries) if e[4] == 'effect'}
        Path(a.model).write_text(json.dumps(md) + '\n', encoding='utf-8')
    print('\n'.join(rep))


if __name__ == '__main__':
    main()
