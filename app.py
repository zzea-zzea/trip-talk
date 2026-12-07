"""오사카 회화 — 한국어 문장을 일본어 + 한글 발음으로 바꿔 주는 백엔드.

페이지(app.js)는 새 문장을 저장할 때 api/translate?ko=... 를 불러
{ok, ja, romaji, rom} 을 받는다(POST 로 {ko} JSON 을 보내도 된다). 인터넷이 없거나 구글 쪽이 막히면 ok=false 로 답한다.

- 번역: translate.googleapis.com 의 translate_a/single (client=at, sl=ko, tl=ja)
- 발음: 같은 엔드포인트로 일본어의 로마자 표기를 받아(dt=rm) 한글 음차로 옮긴다.
  로마자→한글 규칙은 app.js 안의 romajiToHangul 과 같은 표를 쓴다.
"""
import html
import json
import re
import urllib.parse
import urllib.request

from flask import Flask, jsonify, request

app = Flask(__name__)

UA = ('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 '
      '(KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')
TIMEOUT = 3.0          # 번역 + 발음 두 번 부르므로 요청 전체 10초 안에 들어오게 짧게
# 구글 번역 엔드포인트 두 곳 — 한쪽이 429로 막히면 다른 쪽으로 넘어간다.
GOOGLE = (
    ('https://clients5.google.com/translate_a/single', 'dict-chrome-ex'),
    ('https://translate.googleapis.com/translate_a/single', 'at'),
)


def _get_json(url, timeout=TIMEOUT):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return json.loads(res.read().decode('utf-8'))


def _google(text, sl, tl, with_rom=False):
    """번역문과 (요청하면) 원문의 로마자 표기를 돌려준다. 구글 엔드포인트를 차례로 시도."""
    for base, client in GOOGLE:
        try:
            url = base + '?' + urllib.parse.urlencode(
                {'client': client, 'sl': sl, 'tl': tl, 'dt': 't', 'q': text})
            if with_rom:
                url += '&dt=rm'
            data = _get_json(url)
            chunks = data[0] if data and isinstance(data[0], list) else []
            trans = ''.join(c[0] for c in chunks if c and isinstance(c[0], str))
            if not trans.strip():
                continue
            romaji = ''
            for c in chunks:
                if c and len(c) > 3 and isinstance(c[3], str) and c[3]:
                    romaji = c[3]
            return trans.strip(), romaji.strip()
        except Exception:
            continue
    raise RuntimeError('google failed')


def _mymemory(text, sl, tl):
    """마지막 수단 — 번역만 해 주고 로마자 표기는 없다."""
    url = 'https://api.mymemory.translated.net/get?' + urllib.parse.urlencode(
        {'q': text, 'langpair': sl + '|' + tl})
    data = _get_json(url, timeout=4.0)
    out = (data.get('responseData') or {}).get('translatedText') or ''
    return html.unescape(out).strip()


# ---------------------------------------------------------------- 로마자 → 한글
CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'
JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'
JONG = ' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'

MORA = {
    'a': ('ㅇ', 'ㅏ'), 'i': ('ㅇ', 'ㅣ'), 'u': ('ㅇ', 'ㅜ'), 'e': ('ㅇ', 'ㅔ'), 'o': ('ㅇ', 'ㅗ'),
    'ka': ('ㅋ', 'ㅏ'), 'ki': ('ㅋ', 'ㅣ'), 'ku': ('ㅋ', 'ㅜ'), 'ke': ('ㅋ', 'ㅔ'), 'ko': ('ㅋ', 'ㅗ'),
    'kya': ('ㅋ', 'ㅑ'), 'kyu': ('ㅋ', 'ㅠ'), 'kyo': ('ㅋ', 'ㅛ'), 'kye': ('ㅋ', 'ㅖ'),
    'ga': ('ㄱ', 'ㅏ'), 'gi': ('ㄱ', 'ㅣ'), 'gu': ('ㄱ', 'ㅜ'), 'ge': ('ㄱ', 'ㅔ'), 'go': ('ㄱ', 'ㅗ'),
    'gya': ('ㄱ', 'ㅑ'), 'gyu': ('ㄱ', 'ㅠ'), 'gyo': ('ㄱ', 'ㅛ'),
    'sa': ('ㅅ', 'ㅏ'), 'shi': ('ㅅ', 'ㅣ'), 'si': ('ㅅ', 'ㅣ'), 'su': ('ㅅ', 'ㅡ'),
    'se': ('ㅅ', 'ㅔ'), 'so': ('ㅅ', 'ㅗ'),
    'sha': ('ㅅ', 'ㅑ'), 'shu': ('ㅅ', 'ㅠ'), 'she': ('ㅅ', 'ㅖ'), 'sho': ('ㅅ', 'ㅛ'),
    'sya': ('ㅅ', 'ㅑ'), 'syu': ('ㅅ', 'ㅠ'), 'syo': ('ㅅ', 'ㅛ'),
    'za': ('ㅈ', 'ㅏ'), 'ji': ('ㅈ', 'ㅣ'), 'zi': ('ㅈ', 'ㅣ'), 'zu': ('ㅈ', 'ㅡ'),
    'ze': ('ㅈ', 'ㅔ'), 'zo': ('ㅈ', 'ㅗ'),
    'ja': ('ㅈ', 'ㅏ'), 'ju': ('ㅈ', 'ㅜ'), 'je': ('ㅈ', 'ㅔ'), 'jo': ('ㅈ', 'ㅗ'),
    'jya': ('ㅈ', 'ㅑ'), 'jyu': ('ㅈ', 'ㅠ'), 'jyo': ('ㅈ', 'ㅛ'),
    'ta': ('ㅌ', 'ㅏ'), 'chi': ('ㅊ', 'ㅣ'), 'ti': ('ㅊ', 'ㅣ'), 'tsu': ('ㅊ', 'ㅡ'),
    'tu': ('ㅊ', 'ㅡ'), 'te': ('ㅌ', 'ㅔ'), 'to': ('ㅌ', 'ㅗ'),
    'cha': ('ㅊ', 'ㅏ'), 'chu': ('ㅊ', 'ㅜ'), 'che': ('ㅊ', 'ㅔ'), 'cho': ('ㅊ', 'ㅗ'),
    'tya': ('ㅊ', 'ㅑ'), 'tyu': ('ㅊ', 'ㅠ'), 'tyo': ('ㅊ', 'ㅛ'),
    'da': ('ㄷ', 'ㅏ'), 'di': ('ㅈ', 'ㅣ'), 'du': ('ㅈ', 'ㅡ'), 'de': ('ㄷ', 'ㅔ'), 'do': ('ㄷ', 'ㅗ'),
    'na': ('ㄴ', 'ㅏ'), 'ni': ('ㄴ', 'ㅣ'), 'nu': ('ㄴ', 'ㅜ'), 'ne': ('ㄴ', 'ㅔ'), 'no': ('ㄴ', 'ㅗ'),
    'nya': ('ㄴ', 'ㅑ'), 'nyu': ('ㄴ', 'ㅠ'), 'nyo': ('ㄴ', 'ㅛ'),
    'ha': ('ㅎ', 'ㅏ'), 'hi': ('ㅎ', 'ㅣ'), 'fu': ('ㅎ', 'ㅜ'), 'hu': ('ㅎ', 'ㅜ'),
    'he': ('ㅎ', 'ㅔ'), 'ho': ('ㅎ', 'ㅗ'),
    'hya': ('ㅎ', 'ㅑ'), 'hyu': ('ㅎ', 'ㅠ'), 'hyo': ('ㅎ', 'ㅛ'),
    'ba': ('ㅂ', 'ㅏ'), 'bi': ('ㅂ', 'ㅣ'), 'bu': ('ㅂ', 'ㅜ'), 'be': ('ㅂ', 'ㅔ'), 'bo': ('ㅂ', 'ㅗ'),
    'bya': ('ㅂ', 'ㅑ'), 'byu': ('ㅂ', 'ㅠ'), 'byo': ('ㅂ', 'ㅛ'),
    'pa': ('ㅍ', 'ㅏ'), 'pi': ('ㅍ', 'ㅣ'), 'pu': ('ㅍ', 'ㅜ'), 'pe': ('ㅍ', 'ㅔ'), 'po': ('ㅍ', 'ㅗ'),
    'pya': ('ㅍ', 'ㅑ'), 'pyu': ('ㅍ', 'ㅠ'), 'pyo': ('ㅍ', 'ㅛ'),
    'ma': ('ㅁ', 'ㅏ'), 'mi': ('ㅁ', 'ㅣ'), 'mu': ('ㅁ', 'ㅜ'), 'me': ('ㅁ', 'ㅔ'), 'mo': ('ㅁ', 'ㅗ'),
    'mya': ('ㅁ', 'ㅑ'), 'myu': ('ㅁ', 'ㅠ'), 'myo': ('ㅁ', 'ㅛ'),
    'ya': ('ㅇ', 'ㅑ'), 'yu': ('ㅇ', 'ㅠ'), 'yo': ('ㅇ', 'ㅛ'), 'ye': ('ㅇ', 'ㅖ'), 'yi': ('ㅇ', 'ㅣ'),
    'ra': ('ㄹ', 'ㅏ'), 'ri': ('ㄹ', 'ㅣ'), 'ru': ('ㄹ', 'ㅜ'), 're': ('ㄹ', 'ㅔ'), 'ro': ('ㄹ', 'ㅗ'),
    'rya': ('ㄹ', 'ㅑ'), 'ryu': ('ㄹ', 'ㅠ'), 'ryo': ('ㄹ', 'ㅛ'),
    'wa': ('ㅇ', 'ㅘ'), 'wi': ('ㅇ', 'ㅟ'), 'we': ('ㅇ', 'ㅞ'), 'wo': ('ㅇ', 'ㅝ'),
    'fa': ('ㅍ', 'ㅏ'), 'fi': ('ㅍ', 'ㅣ'), 'fe': ('ㅍ', 'ㅔ'), 'fo': ('ㅍ', 'ㅗ'),
    'va': ('ㅂ', 'ㅏ'), 'vi': ('ㅂ', 'ㅣ'), 'vu': ('ㅂ', 'ㅜ'), 've': ('ㅂ', 'ㅔ'), 'vo': ('ㅂ', 'ㅗ'),
}
KEYS = sorted(MORA.keys(), key=len, reverse=True)
VOWELS = 'aiueo'
GEMI = {'k': 'ㄱ', 'g': 'ㄱ', 's': 'ㅅ', 't': 'ㅅ', 'p': 'ㅂ', 'b': 'ㅂ',
        'd': 'ㄷ', 'z': 'ㅅ', 'c': 'ㅅ', 'j': 'ㅅ', 'm': 'ㅁ', 'n': 'ㄴ',
        'r': 'ㄹ', 'f': 'ㅂ', 'h': 'ㅅ'}
DIGIT = {0: 'zero', 1: 'ichi', 2: 'ni', 3: 'san', 4: 'yon', 5: 'go',
         6: 'roku', 7: 'nana', 8: 'hachi', 9: 'kyu'}
TSU = {1: 'hitotsu', 2: 'futatsu', 3: 'mittsu', 4: 'yottsu', 5: 'itsutsu',
       6: 'muttsu', 7: 'nanatsu', 8: 'yattsu', 9: 'kokonotsu', 10: 'to'}


def _syl(cho, jung):
    return chr(0xAC00 + (CHO.index(cho) * 21 + JUNG.index(jung)) * 28)


def _with_jong(s, jong):
    if not s:
        return s
    c = ord(s[-1])
    if c < 0xAC00 or c > 0xD7A3:
        return s + jong
    if (c - 0xAC00) % 28:
        return s
    return s[:-1] + chr(c + JONG.index(jong))


def _number_romaji(num):
    n = int(num)
    if n == 0:
        return 'zero'
    if n > 9999:
        return str(n)
    out = ''
    sen, n = divmod(n, 1000)
    if sen:
        out += ('' if sen == 1 else 'san' if sen == 3 else 'hassen' if sen == 8
                else DIGIT[sen]) + 'sen'
    hy, n = divmod(n, 100)
    if hy:
        out += ('' if hy == 1 else 'sanbyaku' if hy == 3 else 'roppyaku' if hy == 6
                else 'happyaku' if hy == 8 else DIGIT[hy]) + ('hyaku' if hy not in (3, 6, 8) else '')
    ju, n = divmod(n, 10)
    if ju:
        out += ('' if ju == 1 else DIGIT[ju]) + 'ju'
    if n:
        out += DIGIT[n]
    return out


def _romaji_word(w):
    out = ''
    i = 0
    n = len(w)
    last_jung = ''
    while i < n:
        c = w[i]
        if w[i:i + 3] == 'tch':                    # っち
            out = _with_jong(out, 'ㅅ')
            i += 1
            continue
        if i + 1 < n and c == w[i + 1] and c in GEMI:   # っ (자음 겹침)
            out = _with_jong(out, GEMI[c])
            i += 1
            continue
        nx = w[i + 1] if i + 1 < n else ''
        if c == 'n' and (nx == '' or (nx != 'y' and nx not in VOWELS)):
            if not out:
                out = '은'
            else:
                before = out
                out = _with_jong(out, 'ㄴ')
                if out == before:
                    out = before + 'ㄴ'
            i += 1
            continue
        if c == 'm' and nx and nx not in VOWELS and nx != 'y':   # shimbun 의 ん
            before = out
            out = _with_jong(out, 'ㄴ')
            if out == before:
                out = before + 'ㄴ'
            i += 1
            continue
        hit = None
        for k in KEYS:
            if w.startswith(k, i):
                hit = k
                break
        if hit:
            if hit == 'u' and last_jung == 'ㅗ':      # おう·こう 같은 장음은 한 번만 적는다
                i += 1
                continue
            out += _syl(*MORA[hit])
            last_jung = MORA[hit][1]
            i += len(hit)
        else:
            i += 1
    return out


def _convert_token(tok):
    tail = ''
    m = re.search(r'[.,?!~]+$', tok)
    if m:
        tail = m.group(0)
        tok = tok[:len(tok) - len(tail)]
    body = ''
    dm = re.match(r'^(\d+)(.*)$', tok)
    if dm:
        num, rest = dm.group(1), dm.group(2)
        if rest.startswith('tsu'):
            body += _romaji_word(TSU.get(int(num), _number_romaji(num)))
            rest = rest[3:]
        else:
            body += _romaji_word(_number_romaji(num))
        tok = rest
    body += _romaji_word(tok)
    return body + tail


def romaji_to_hangul(src):
    if not src:
        return ''
    s = src.lower()
    for a, b in (('ā', 'a'), ('à', 'a'), ('á', 'a'), ('â', 'a'), ('ī', 'i'), ('ì', 'i'),
                 ('í', 'i'), ('î', 'i'), ('ū', 'u'), ('ù', 'u'), ('ú', 'u'), ('û', 'u'),
                 ('ē', 'e'), ('è', 'e'), ('é', 'e'), ('ê', 'e'), ('ō', 'o'), ('ò', 'o'),
                 ('ó', 'o'), ('ô', 'o'), ("’", ''), ("'", ''), ('`', ''),
                 ('、', ','), ('。', '.'), ('？', '?'), ('！', '!')):
        s = s.replace(a, b)
    words = [_convert_token(t) for t in s.split()]
    return ' '.join(w for w in words if w)


# ---------------------------------------------------------------- routes
@app.get('/api/load')
def load():
    return jsonify(ok=True)


@app.route('/api/translate', methods=['GET', 'POST'])
def translate():
    if request.method == 'POST':
        body = request.get_json(silent=True) or {}
        ko = (body.get('ko') or '').strip()
    else:
        ko = (request.args.get('ko') or '').strip()
    if not ko:
        return jsonify(ok=False, error='empty'), 400
    if len(ko) > 200:
        return jsonify(ok=False, error='too_long'), 400
    try:
        ja = ''
        try:
            ja, _ = _google(ko, 'ko', 'ja')
        except Exception:
            ja = _mymemory(ko, 'ko', 'ja')
        if not ja:
            raise RuntimeError('empty translation')
    except Exception:
        return jsonify(ok=False, error='translate_failed'), 502
    romaji = ''
    try:
        _, romaji = _google(ja, 'ja', 'en', with_rom=True)
    except Exception:
        romaji = ''
    return jsonify(ok=True, ja=ja, romaji=romaji,
                   rom=romaji_to_hangul(romaji) if romaji else '')
