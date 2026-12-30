#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
speech_text.py - o texto que a voz recebe e a conferência do que ela disse. Só funções puras.

Toda voz recebe os números por extenso: nenhum motor precisa adivinhar como se lê "R$ 1.250,90" ou "48217".
Rode `python speech_text.py` para a checagem rápida.
"""
from __future__ import annotations

import difflib
import re
import unicodedata
from typing import Any, Iterable

_UN = "zero um dois três quatro cinco seis sete oito nove dez onze doze treze catorze quinze dezesseis dezessete dezoito dezenove".split()
_DEZ = "_ _ vinte trinta quarenta cinquenta sessenta setenta oitenta noventa".split()
_CEM = "_ cento duzentos trezentos quatrocentos quinhentos seiscentos setecentos oitocentos novecentos".split()
_MES = "_ janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro".split()
_ORD = "_ primeiro segundo terceiro quarto quinto sexto sétimo oitavo nono".split()
_ORD_10 = "_ décimo vigésimo trigésimo quadragésimo quinquagésimo sexagésimo septuagésimo octogésimo nonagésimo".split()
_UNIDADES = {
    "km": ("quilômetro", "quilômetros"), "m": ("metro", "metros"), "cm": ("centímetro", "centímetros"), "mm": ("milímetro", "milímetros"),
    "m²": ("metro quadrado", "metros quadrados"), "km²": ("quilômetro quadrado", "quilômetros quadrados"), "m³": ("metro cúbico", "metros cúbicos"),
    "kg": ("quilo", "quilos"), "g": ("grama", "gramas"), "mg": ("miligrama", "miligramas"), "t": ("tonelada", "toneladas"),
    "l": ("litro", "litros"), "ml": ("mililitro", "mililitros"), "kwh": ("quilowatt-hora", "quilowatts-hora"), "px": ("pixel", "pixels"), "un": ("unidade", "unidades"),
    "h": ("hora", "horas"), "hs": ("hora", "horas"), "hrs": ("hora", "horas"), "min": ("minuto", "minutos"), "s": ("segundo", "segundos"), "sec": ("segundo", "segundos"), "ms": ("milissegundo", "milissegundos"),
    "kb": ("kilobyte", "kilobytes"), "mb": ("megabyte", "megabytes"), "gb": ("gigabyte", "gigabytes"), "tb": ("terabyte", "terabytes"),
}
_MOEDA = {"R$": ("real", "reais"), "US$": ("dólar", "dólares"), "U$": ("dólar", "dólares"), "$": ("dólar", "dólares"), "€": ("euro", "euros"), "£": ("libra", "libras")}
_COIN = "|".join(re.escape(c) for c in _MOEDA)
_POR = "h hora dia semana mês mes ano min minuto s segundo kg km l litro m² m³ un unidade pessoa hour day week month mo year yr user".split()
# "dez." é dezembro, e não o número dez; "Dec 30, 2026" e "30/dez/2026" são a mesma data
_MES_3 = {"jan": 1, "fev": 2, "feb": 2, "mar": 3, "abr": 4, "apr": 4, "mai": 5, "may": 5, "jun": 6, "jul": 7, "ago": 8, "aug": 8, "set": 9, "sep": 9, "out": 10, "oct": 10, "nov": 11, "dez": 12, "dec": 12}
_MONTH = r"jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?"
_MES_ABREV = rf"{_MONTH}|fev|abr|mai|ago|set|out|dez"
_SEMANA = {**dict.fromkeys(("seg", "mon"), "segunda-feira"), **dict.fromkeys(("ter", "tue"), "terça-feira"), **dict.fromkeys(("qua", "wed"), "quarta-feira"), **dict.fromkeys(("qui", "thu"), "quinta-feira"),
           **dict.fromkeys(("sex", "fri"), "sexta-feira"), **dict.fromkeys(("sáb", "sab", "sat"), "sábado"), **dict.fromkeys(("dom", "sun"), "domingo")}
_CODIGO = {"USD": "US$", "BRL": "R$", "EUR": "€", "GBP": "£"}
_GRANDE = {"mi": "milh", "mm": "milh", "m": "milh", "million": "milh", "bi": "bilh", "b": "bilh", "billion": "bilh", "tri": "trilh", "t": "trilh", "trillion": "trilh"}
# "parcela 3/12" é "três de doze", e "em 03/12" é uma data; "em 12/2026" é "dezembro", e "contrato 12/2026" é "doze barra"
_PARTE = r"parcelas?|prestaç(?:ão|ões)|páginas?|etapas?|passos?|fases?|it(?:em|ens)|folhas?|volumes?|tentativas?|partes?|lotes?|slides?"
_QUANDO = r"período|mês|competência|referência|validade|vencimento|em|de|desde|até|a|e|entre"


def _join(rest: int) -> str:
    """"dois milhões e quinhentos mil", mas "um milhão duzentos e cinquenta mil"."""
    while rest >= 1000 and rest % 1000 == 0:
        rest //= 1000
    return " e " if rest <= 100 or rest % 100 == 0 else " "


def num_pt(n: int, fem: bool = False) -> str:
    """Número por extenso (0 a 999 bilhões)."""
    for size, one, many in ((10**9, "bilhão", "bilhões"), (10**6, "milhão", "milhões")):
        if n >= size:
            rest = n % size
            head = f"um {one}" if n // size == 1 else f"{num_pt(n // size)} {many}"
            return head + ("" if not rest else _join(rest) + num_pt(rest, fem))
    if n >= 1000:
        head = "mil" if n // 1000 == 1 else num_pt(n // 1000, fem) + " mil"
        rest = n % 1000
        return head + ("" if not rest else _join(rest) + num_pt(rest, fem))
    if n >= 100:
        head = "cem" if n == 100 else _CEM[n // 100]
        if fem and n >= 200:
            head = head[:-2] + "as"
        return head + ("" if n % 100 == 0 else " e " + num_pt(n % 100, fem))
    if n >= 20:
        return _DEZ[n // 10] + ("" if n % 10 == 0 else " e " + num_pt(n % 10, fem))
    return {1: "uma", 2: "duas"}.get(n, _UN[n]) if fem else _UN[n]


def digits_pt(t: str) -> str:
    """Código lido algarismo por algarismo, com pausa onde havia separador (CPF, telefone) e a cada 3 se for comprido:
    três zeros seguidos sem pausa viram dois para quem ouve."""
    parts = []
    for part in re.findall(r"\d+", t):
        cut = 0 if len(part) <= 6 else 3 + (len(part) % 3 == 1)
        parts += [part] if not cut else [part[:cut], *(part[i : i + 3] for i in range(cut, len(part), 3))]
    return ", ".join(" ".join(_UN[int(c)] for c in part) for part in parts)


_FEM_1 = re.compile(r"(?:a|ção|são|dade|gem|vez|filial|parte|fase|base|chave|equipe|tag|url|api)$")
_FEM_N = re.compile(r"(?:as|ções|sões|dades|gens|giões|niões|questões|vezes|filiais|partes|fases|bases|chaves|classes|análises|cores|redes|ordens|leis|equipes|fontes|tags|urls|apis|issues|branches|features|releases|sprints)$")
_MASC = re.compile(r"(?:dias?|mapas?|[eao]mas?)$|^(?:mas|nas|apenas)$")
_ARTIGO = set("o a os as no na nos nas do da dos das ao à aos às pelo pela este esta esse essa neste nesta nesse nessa deste desta desse dessa num numa um uma".split())


def feminine(n: int, before: list[str], after: str) -> bool:
    """"2 empresas" é "duas empresas", mas "a tabela 2 mostra" é "a tabela dois": depois do nome da coisa, é código."""
    if len(before) == 2 and re.search(r"[^\W\d_]$", before[1]) and not before[1].endswith("s") and (before[0].lower() in _ARTIGO or before[1][0].isupper()):
        return False
    word = after.strip().lower()
    if word in ("a", "à", "na", "das"):  # "1 a 20 de 340" e "1 das 5 salas"
        return word == "das"
    return bool((_FEM_1 if n == 1 else _FEM_N).search(word)) and not _MASC.search(word)


def roman(t: str) -> str:
    """"Anexo IV" e "fase II" com algarismos. Só depois de uma palavra e com duas letras ou mais: "X" sozinho é outra coisa."""
    def value(m: re.Match) -> str:
        if not re.fullmatch("X{0,3}(?:IX|IV|V?I{0,3})", m[0]):
            return m[0]
        v = [{"I": 1, "V": 5, "X": 10}[c] for c in m[0]]
        return str(sum(-a if a < b else a for a, b in zip(v, [*v[1:], 0])))
    return re.sub(r"(?<=[^\W\d_] )[IVX]{2,}\b", value, t)


def canonical(t: str, locale: str = "pt-BR") -> str:
    """O mesmo valor, escrito do jeito que o resto daqui conhece: "$1,250.90" vira "$1.250,90", "R$ 1,2 mi" vira "R$ 1,2
    milhão", "Dec 30, 2026" vira "30/12/2026" e "3:45 PM" vira "15:45". O que só pode ser de um formato é convertido sempre.
    "1,234" e "05/06/2026" servem para os dois, e aí vale o idioma do app (`context.locale` do roteiro)."""
    english, month_first = locale.lower().startswith("en"), locale.lower() in ("en", "en-us")
    start, end = r"(?<![\d.,])(?<!\d-)", r"(?!\d|[.,]\d)"
    swap = lambda m: m[0].translate({44: ".", 46: ","})

    t = re.sub(rf"\b({'|'.join(_CODIGO)})\s?(?=-?\d)", lambda m: _CODIGO[m[1]] + " ", t)  # "USD 1,250.90" e "1.250,90 USD"
    t = re.sub(rf"(?<![\w$€£.,-])(?<![$€£]\s)(\d[\d.,]*)\s?({'|'.join(_CODIGO)})\b", lambda m: f"{_CODIGO[m[2]]} {m[1]}", t)
    t = re.sub(rf"{start}\d{{1,3}}(?:,\d{{3}})+\.\d+{end}|{start}\d{{1,3}}(?:,\d{{3}}){{2,}}{end}", swap, t)
    if english:
        t = re.sub(rf"{start}\d{{1,3}}[.,]\d{{3}}{end}", swap, t)
    else:  # em dinheiro que não é real, três casas depois da vírgula são milhares: "$12,500"
        t = re.sub(rf"((?<!R)\$|[€£])(\s?\d{{1,3}},\d{{3}}){end}", lambda m: m[1] + m[2].replace(",", "."), t)
    t = re.sub(rf"((?:{_COIN})\s?-?\d+)\.(\d{{1,2}}){end}", r"\1,\2", t)  # "$99.90" e "R$ 99.90"
    t = re.sub(rf"{start}(\d+)\.(\d{{1,2}})(?=\s?%|[kKMB]\b|\s(?:mil|mi|bi|tri|milh\w+|bilh\w+|trilh\w+|thousand|million|billion|trillion)\b)", r"\1,\2", t)

    def big(m: re.Match) -> str:
        coin, n, cents, mark = m[1] or "", m[2], m[3] or "", m[4]
        glued = not m[0][-len(mark) - 1].isspace()
        if mark in ("k", "K", "thousand"):
            if mark != "thousand" and (not glued or (not coin and not cents and n in ("4" if mark == "k" else "248"))):  # "vídeo em 4K"
                return m[0]
            return f"{coin}{n}{cents} mil" if cents else f"{coin}{n}.000"
        if mark in ("mi", "bi", "tri"):
            if english or (mark == "tri" and not (coin or cents)):
                return m[0]
        elif len(mark) <= 2 and not (coin or (cents and glued and mark != "T")):  # "tamanho M", "10M" e "5 T" não são milhões
            return m[0]
        return f"{coin}{n}{cents} {_GRANDE[mark.lower()]}{'ão' if int(n) < 2 else 'ões'}"

    t = re.sub(rf"((?:{_COIN})\s?)?{start}(\d{{1,3}})(,\d{{1,2}})?\s?(k|K|mi|bi|tri|MM|M|B|T|thousand|million|billion|trillion)\b(?!-\w)", big, t)

    def month_day(m: re.Match) -> str:
        before, a, b, y = m[1] or "", int(m[2]), int(m[3]), m[4]
        sure = 1 <= a <= 12 < b <= 31 and y and len(y) == 4
        if not sure and not (month_first and (y or re.search(r"\b(?:dia|vence|em|desde|até|para) $", before, re.I)) and 1 <= a <= 12 and 1 <= b <= 31):
            return m[0]
        return f"{before}{b:02d}/{a:02d}" + (f"/{y}" if y else "")

    t = re.sub(r"(?<![\w/.,-])(\d\d)([.-])(\d\d)\2((?:19|20)\d\d)(?![\w/-]|[.,]\d)", r"\1/\3/\4", t)  # 30.12.2026
    t = re.sub(r"(\b[^\W\d]+ )?(?<![\w/.-])(\d{1,2})/(\d{1,2})(?:/(\d{4}|\d{2}))?(?![\d/-]|[.,]\d)", month_day, t)

    # o mês escrito: "30 de dez. de 2026", "dez/26", "Dec 30, 2026", "30 Dec 2026". O ponto da abreviação sai; o da frase fica
    dot, year = r"(?:\.(?=,|\s+(?-i:[a-zà-ÿ\d(])))?", r"((?:19|20)\d\d)"
    century = lambda y: y if len(y) == 4 else f"20{y}"
    day = lambda d, mo, y: f"{int(d):02d}/{_MES_3[mo[:3].lower()]:02d}" + (f"/{century(y)}" if y else "")
    t = re.sub(rf"(?<![\w/.-])(?-i:(?=[JFMASOND]))({_MONTH})\.?\s+(\d{{1,2}})(?:st|nd|rd|th)?(?:,?\s+{year})?\b(?![/:]|[.,]\d)", lambda m: day(m[2], m[1], m[3]), t, flags=re.I)
    t = re.sub(rf"(?<![\w/.-])(\d{{1,2}})º?(?:\s+de\s+|\s*[/-]\s*|\s+)({_MES_ABREV})\b{dot}(?:(?:\s+de\s+|[/-]|,?\s+){year}\b|(?:[/-]|(?<=\.)\sde\s)(\d\d)\b)?(?!\s(?:of|be|not|have|aside|up|to|by)\b)", lambda m: day(m[1], m[2], m[3] or m[4]) if 1 <= int(m[1]) <= 31 else m[0], t, flags=re.I)
    t = re.sub(rf"(?<![\w/.-])({_MES_ABREV})\b(?:\.?(?:\s+de\s+|/|-|\s+){year}|(?:/|\.\sde\s)(\d\d))\b(?!/)", lambda m: f"{_MES[_MES_3[m[1][:3].lower()]]} de {century(m[2] or m[3])}", t, flags=re.I)
    t = re.sub(rf"\b({_MES_ABREV})\.(?=\s(?:a|e|até)\s)", lambda m: _MES[_MES_3[m[1][:3].lower()]], t, flags=re.I)  # "de jan. a dez. de 2026"
    t = re.sub(rf"(?<![\d/.,-])1(?= de (?:{'|'.join(_MES[1:])})\b)", "1º", t, flags=re.I)
    t = re.sub(r"\b(seg|ter|qua|qui|sex|s[áa]b|dom)\.(?=,?\s*\d)|\b(mon|tue|wed|thu|fri|sat|sun)(?:(?:s|nes|rs|ur)?day)?(?=,?\s+\d\d/\d\d)", lambda m: _SEMANA[(m[1] or m[2]).lower()], t, flags=re.I)

    def clock24(m: re.Match) -> str:
        h = int(m[1]) % 12 + (12 if m[3] in "pP" else 0)
        return f"{h}:{m[2]}" if m[2] else f"{h}h"

    return re.sub(r"(?<![\d:])(1[0-2]|0?[1-9])(?::([0-5]\d)(?::[0-5]\d)?)?\s?([ap])(?:\.m\.|m\b)", clock24, t, flags=re.I)


def spoken(t: str, pronounce: dict[str, str] | None = None, locale: str = "pt-BR") -> str:
    """Texto como deve ser FALADO: nomes do jeito que se diz e todo número por extenso."""
    for name, how in (pronounce or {}).items():
        t = re.sub(rf"(?<!\w){re.escape(name)}(?!\w)", how, t)
    t = canonical(t, locale)
    # e-mail, endereço e nome de arquivo, como se dita: "ana@exemplo.com" é "ana arroba exemplo ponto com"
    sign = {"@": " arroba ", ".": " ponto ", "/": " barra ", "-": " traço ", ":": " porta "}
    dictate = lambda m: re.sub(r"[@./:-]", lambda c: sign[c[0]], re.sub(r"^https?://(?:www\.)?|/$", "", m[0]))
    t = re.sub(r"https?://[^\s,;]*[^\s,;.:!?)]|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?<![\w.@])[\w-]+(?:\.[a-z][\w-]+)+(?:/[\w./-]*\w)?", dictate, t)
    t = re.sub(r"\bponto br\b", "ponto bê erre", t)
    integer = lambda x: int(x.replace(".", ""))
    num = r"\d{1,3}(?:\.\d{3})+(?!\d)|\d+"
    coin = _COIN
    start, end = r"(?<![\d/.,-])", r"(?![\d/-]|[.,]\d)"  # o número inteiro, e não um pedaço de CNPJ ou de processo

    def money(m: re.Match) -> str:
        (one, many), n, cents, scale, fem = _MOEDA[m[1]], integer(m[2]), int((m[3] or "0").ljust(2, "0")), m[4], m[1] == "£"
        if scale or len(m[3] or "") > 2:  # "R$ 1,2 milhão" e o litro a "R$ 5,789"
            frac = f" vírgula {plain(m[3])}" if m[3] else ""
            return f"{num_pt(n, fem and not scale)}{frac} " + (f"{scale} " if scale else "") + (many if scale in (None, "mil") else f"de {many}")
        out = [f"{num_pt(n, fem)} {'de ' if n and n % 10**6 == 0 else ''}{one if n == 1 else many}"] if n or not cents else []
        return " e ".join(out + ([f"{num_pt(cents)} centavo" + ("" if cents == 1 else "s")] if cents else []))

    def plain(x: str) -> str:  # zero à esquerda ou comprido demais = código
        return digits_pt(x) if (len(x) > 1 and x[0] == "0") or len(x) > 6 else num_pt(int(x))

    def date(m: re.Match) -> str:
        d, mo, year = int(m[1]), int(m[2]), int(m[3]) if m.re.groups > 2 else None
        if not (1 <= d <= 31 and 1 <= mo <= 12):
            return m[0]
        if year is not None and year < 100:
            year += 1900 if year > 50 else 2000
        return ("primeiro" if d == 1 else num_pt(d)) + f" de {_MES[mo]}" + (f" de {num_pt(year)}" if year else "")

    def clock(m: re.Match) -> str:
        h, mi = int(m[1]), int(m[2] or 0)
        return f"{num_pt(h, True)} hora{'' if h == 1 else 's'}" + (f" e {num_pt(mi)} minuto{'' if mi == 1 else 's'}" if mi else "")

    def duration(m: re.Match) -> str:
        parts = [f"{num_pt(int(n), fem)} {name}{'' if int(n) == 1 else 's'}" for n, name, fem in zip(m.groups(), ("hora", "minuto", "segundo"), (True, False, False)) if int(n)]
        return " e ".join(filter(None, [", ".join(parts[:-1]), *parts[-1:]])) or "zero segundos"

    def ordinal(m: re.Match) -> str:
        n = int(m[1])
        if not 1 <= n <= 99:
            return num_pt(n)
        words = [w for w in (_ORD_10[n // 10], _ORD[n % 10]) if w != "_"]
        return " ".join(words if m[2] in "ºo°" else [w[:-1] + "a" for w in words])

    def unit(m: re.Match) -> str:
        if m[3] in ("G", "M", "S", "T"):  # "5G" e "10M" não são gramas nem metros
            return m[0]
        one, many = _UNIDADES[m[3].lower()]
        return f"{m[1]}{m[2] or ''} {one if m[1] == '1' and not m[2] else many}"

    def dotted(m: re.Match) -> str:
        parts = m[0].split(".")
        thousands = len(parts[0]) <= 3 and all(len(x) == 3 for x in parts[1:])
        address = len(parts) == 4 and all(int(x) < 256 for x in parts) and any(int(x) for x in parts[1:])
        if thousands and parts[0][0] != "0" and not address:
            return m[0]  # 1.250.000
        return digits_pt(m[0]) if thousands and len(parts[0]) > 1 and not address else " ponto ".join(plain(x) for x in parts)

    def integer_word(m: re.Match) -> str:
        raw, after = m[1], (m[2] or "")
        if "." not in raw and ((len(raw) > 1 and raw[0] == "0") or len(raw) > 6):
            return digits_pt(raw) + after
        n = integer(raw)
        of = " de" if n and n % 10**6 == 0 and len(after) > 3 else ""  # "dois milhões de linhas"
        return num_pt(n, feminine(n, m.string[: m.start()].split()[-2:], after)) + of + after

    t = roman(t)
    t = re.sub(r"(?<=\d)\s?(k?m)([23])\b", lambda m: f" {m[1]}{'²³'[int(m[2]) - 2]}", t)
    t = re.sub(r"\b(UTC|GMT)\s?([-−–+])\s?(?=\d)", lambda m: f"{m[1]} {'mais' if m[2] == '+' else 'menos'} ", t)
    t = re.sub(r"(?<!\d[A-Za-zÀ-ÿ])(?<=[A-Za-zÀ-ÿ])-?(?=\d)|#(?=\w)", " ", t)  # "CA-01", "v2.3", "#4521"
    # telefone: o DDD é um número ("onze"), e o resto vai algarismo por algarismo
    t = re.sub(r"(?:\+(\d\d)\s?)?(?:\((\d\d)\)\s?|\b(\d\d)\s(?=\d{4,5}-))(\d{4,5}-?\d{4})\b", lambda m: ", ".join([*(["mais " + plain(m[1])] if m[1] else []), plain(m[2] or m[3]), digits_pt(m[4])]), t)
    t = re.sub(r"\b0[389]00[ -]?\d{3}[ -]?\d{3,4}\b", lambda m: digits_pt(m[0]), t)
    t = re.sub(rf"((?:{coin})\s?\d[\d.,]*)(\s?)[-–]\2(?=(?:{coin})\s?\d)", r"\1 a ", t)  # filtro "R$ 100 - R$ 200"
    t = re.sub(rf"({coin})(\s?\d[\d.,]*)[-–](?=\d[\d.,]*(?![\d%]|\s?%))", r"\1\2 a \1 ", t)  # "R$ 100-200"
    t = re.sub(rf"({coin})\s*[-−–]\s*(?=\d)", r"-\1 ", t)
    t = re.sub(rf"(?<![\w)])[-−–](?=(?:(?:{coin})\s?)?\d)", "menos ", t)
    t = re.sub(rf"(?<![\w)])\+(?=(?:(?:{coin})\s?)?\d)", "mais ", t)
    for mark, how in (("≥|>=", "maior ou igual a"), ("≤|<=", "menor ou igual a"), ("±", "mais ou menos"), ("<", "menor que")):
        t = re.sub(rf"\s*(?:{mark})\s*(?=(?:{coin})?\s?\d)", f" {how} ", t)
    each = {"h": "hora", "min": "minuto", "s": "segundo", "kg": "quilo", "km": "quilômetro", "l": "litro", "un": "unidade", "mes": "mês", "m²": "metro quadrado", "m³": "metro cúbico",
            "hour": "hora", "day": "dia", "week": "semana", "month": "mês", "mo": "mês", "year": "ano", "yr": "ano", "user": "usuário"}
    t = re.sub(rf"(\d(?:[\d.,]*\d)?\s?(?:[^\W\d_]{{1,12}}[²³]?)?)/({'|'.join(_POR)})\b(?!/)", lambda m: f"{m[1]} por {each.get(m[2], m[2])}", t)

    t = re.sub(rf"({coin})\s*({num})(?:,(\d+))?(?:\s+(mil|milhão|milhões|bilhão|bilhões|trilhão|trilhões)\b)?", money, t)
    t = re.sub(r"(?<=\d),00(?!\d)", "", t)  # valor sem a moeda: "1.250,00" é "mil duzentos e cinquenta", como se fala

    t = re.sub(rf"{start}(\d{{4}})-(\d{{2}})-(\d{{2}}){end}", r"\3/\2/\1", t)
    t = re.sub(r"(\d{1,2}/\d{1,2}(?:/\d{2,4})?)\s?[-–]\s?(?=\d{1,2}/\d{1,2})", r"\1 a ", t)  # 01/05 - 31/05
    t = re.sub(r"(\d,\d+)/(?=\d)", r"\1 de ", t)  # nota 4,5/5
    t = re.sub(rf"{start}(\d{{1,2}})/(\d{{1,2}})/(\d{{4}}){end}", date, t)
    t = re.sub(rf"{start}(\d{{2}})/(\d{{2}})/(\d{{2}}){end}", date, t)
    t = re.sub(rf"{start}[1-9]\d{{0,2}}(?:/[1-9]\d{{0,2}}){{2,}}{end}", lambda m: " e ".join(m[0].replace("/", ", ").rsplit(", ", 1)), t)  # 30/60/90 dias
    t = re.sub(rf"\b((?:{_PARTE})\s+)(\d{{1,3}})/(\d{{1,3}}){end}", lambda m: f"{m[1]}{int(m[2])} de {int(m[3])}", t, flags=re.I)
    t = re.sub(rf"\b((?:{_QUANDO})\s+)(0[1-9]|1[0-2])/((?:19|20)\d\d){end}", lambda m: f"{m[1]}{_MES[int(m[2])]} de {m[3]}", t, flags=re.I)
    t = re.sub(rf"{start}(\d{{1,3}}(?:\.\d{{3}})+|\d{{1,6}})/((?:19|20)\d\d){end}", r"\1 barra \2", t)
    t = re.sub(rf"{start}((?:19|20)\d\d)/(\d\d){end}", r"\1 barra \2", t)  # safra 2025/26
    t = re.sub(rf"{start}(\d{{1,2}})/(\d{{2}}){end}", date, t)
    t = re.sub(rf"{start}([1-9]\d{{0,2}})/([1-9]\d{{0,2}}){end}", lambda m: f"{m[1]} {'de' if int(m[1]) <= int(m[2]) else 'por'} {m[2]}", t)

    t = re.sub(r"(?<![\d:])(\d{1,2}):([0-5]\d):([0-5]\d)(?![\d:])", duration, t)
    t = re.sub(r"(?<=[\dh])\s?[-–]\s?(?=\d{1,2}(?::[0-5]\d|h)(?!\d))", " às ", t)  # 08:00-18:00
    t = re.sub(r"\b([01]?\d|2[0-3])(?::|h)([0-5]\d)(?!\d)(?:\s?h\b|min\b)?", clock, t)
    t = re.sub(r"(?<![\d,.])(\d{1,3})()h\b", clock, t)
    t = re.sub(r"(?<=\d)(?::|\s?[x×]\s?)(?=\d)", " por ", t)  # 16:9, 1920x1080

    # "1-20 de 340" e "10-20 itens" são faixas; o resto com separador é código: CPF, CNPJ, CEP, telefone, processo
    t = re.sub(rf"{start}((?:19|20)\d\d)\s?[-–]\s?(?=(?:19|20)\d\d{end})", r"\1 a ", t)  # 2025-2026
    t = re.sub(rf"{start}(0|[1-9]\d{{0,3}})\s?[-–]\s?([1-9]\d{{0,3}})(?=\s+(?:(?:de|of)\s+\d|[a-zà-ÿ]{{3,}}s\b)|\s?[%°])", lambda m: f"{m[1]} a {m[2]}" if int(m[1]) < int(m[2]) else m[0], t)
    t = re.sub(r"\d+(?:[.\-/]\d+)*(?:-|/)\d+(?:[.\-/]\d+)*", lambda m: digits_pt(m[0]), t)
    t = re.sub(r"\bn[º°]\s*(?=\d)", "número ", t, flags=re.I)
    t = re.sub(r"\b(\d+)(,\d+)?\s?[º°]\s?([CF])\b", lambda m: f"{m[1]}{m[2] or ''} grau{'' if m[1] == '1' and not m[2] else 's'}{' Fahrenheit' if m[3] == 'F' else ''}", t)
    t = re.sub(r"\b(\d+)\s?([ºª°])", ordinal, t)
    t = re.sub(rf"\b({num})(,\d+)?\s?({'|'.join(_UNIDADES)})\b(?!\w)", unit, t, flags=re.I)
    t = re.sub(r"(\d)\s*%", r"\1 por cento", t)
    t = re.sub(r"\b1x\b", "1 vez", t)
    t = re.sub(r"(\d)x\b", r"\1 vezes", t)
    t = re.sub(r"\s&\s", " e ", t)
    t = re.sub(r"\s*(?:→|->|>)\s*", ", ", t)
    t = re.sub(r"(?<=[^\W\d_])/(?=[^\W\d_])", " ", t)  # "e/ou", "PIS/COFINS"
    t = re.sub(rf"({num}),(\d+)", lambda m: f"{num_pt(integer(m[1]))} vírgula {plain(m[2])}", t)
    t = re.sub(r"(?<![\d.,])\d+(?:\.\d+)+(?!\d|[.,]\d)", dotted, t)
    t = re.sub(r"(?<=[A-Za-zÀ-ÿ])-?(?=\d)|(?<=\d)(?=[A-Za-zÀ-ÿ])", " ", t)
    t = re.sub(r"[\"“”«»]", "", t)
    t = re.sub(rf"({num})(\s+[A-Za-zÀ-ÿ]+)?", integer_word, t)
    return re.sub(r" {2,}", " ", t)


def fold(t: str) -> str:
    """Minúsculas, sem acento e sem pontuação: só para comparar."""
    t = "".join(c for c in unicodedata.normalize("NFKD", t.lower()) if not unicodedata.combining(c))
    return re.sub(r"[\W_]+", "", t)


# --------------------------------------------------------------------------- #
# Números: comparar valores, não letras                                       #
# --------------------------------------------------------------------------- #

_VALOR = {fold(w): i for i, w in enumerate(_UN)} | {fold(w): i * 10 for i, w in enumerate(_DEZ) if w != "_"} | {fold(w): i * 100 for i, w in enumerate(_CEM) if w != "_"}
_VALOR |= {"cem": 100, "uma": 1, "duas": 2, "quatorze": 14} | {fold(w)[:-2] + "as": i * 100 for i, w in enumerate(_CEM) if i > 1}
_ESCALA = {"mil": 1000, "milhao": 10**6, "milhoes": 10**6, "bilhao": 10**9, "bilhoes": 10**9}
_MES_N = {fold(m): i for i, m in enumerate(_MES) if i}


def values(t: str) -> list[int]:
    """Os números ditos ou escritos no texto, em ordem. "quatrocentos e sessenta e oito" e "468" dão [468]; "2 milhões e 300
    mil" dá [2300000]; a leitura quebrada "460 e 8" dá [460, 8]. O 1 sozinho fica de fora: "um aviso" é artigo."""
    toks = re.findall(r"\d+(?:\.\d{3})+(?!\d)|\d+[ºª°]?|[^\W\d_]+", t)
    word = lambda k: fold(toks[k]) if k < len(toks) else ""

    def group(k: int) -> tuple[int, int] | None:
        """O valor que começa em `k`, até a palavra de escala: em algarismos, ou de 0 a 999 por extenso."""
        if k < len(toks) and toks[k][0].isdigit():
            return None if toks[k][-1] in "ºª°" else (int(toks[k].replace(".", "")), k + 1)
        if word(k) == "cento" and k and word(k - 1) == "por":  # "5 por cento"
            return None
        total, room, first = 0, 1000, k
        while _VALOR.get(word(k), 1000) < room or (k > first and word(k) == "e" and 0 < _VALOR.get(word(k + 1), 0) < room):
            if word(k) != "e":
                v = _VALOR[word(k)]
                total += v
                room = 100 if v >= 100 else 10 if v >= 20 else 0
            k += 1
        return (total, k) if k > first else None

    out: list[int] = []
    i = 0
    while i < len(toks):
        total, top, at = 0, 10**12, i
        while found := group(at) or ((1, at) if word(at) == "mil" else None):
            n, end = found
            scale = _ESCALA.get(word(end), 1)
            if n * scale >= top:
                break
            total, top, i = total + n * scale, scale, end + (scale > 1)
            at = i + (word(i) == "e")
        if top < 10**12:
            out.append(total)
            continue
        if word(i) in _MES_N:
            out.append(_MES_N[word(i)])
        i += 1
    return [v for v in out if v != 1]


def same_numbers(ref: str, heard: str) -> bool:
    a, b = values(ref), values(heard)
    if a == b or [v for v in a if v] == [v for v in b if v]:  # "R$ 900,00": os centavos zerados não são ditos
        return True
    if not re.search(r"\d[.\-/]\d|(?<!\d)0\d|\d{7}", ref):
        return False
    # CPF, protocolo, telefone: lidos algarismo por algarismo, o reconhecedor agrupa como quer
    def digits(t: str) -> str:
        t = re.sub(r"\b([^\W\d_]+nta|vinte) e ([^\W\d_]+)", lambda m: str(_VALOR[fold(m[1])] + _VALOR[fold(m[2])]) if fold(m[1]) in _VALOR and 0 < _VALOR.get(fold(m[2]), 0) < 10 else m[0], t)
        return "".join(re.findall(r"\d", re.sub(r"[^\W\d_]+", lambda m: str(_VALOR.get(fold(m[0]), "")), t)))
    return digits(ref) == digits(heard)


# --------------------------------------------------------------------------- #
# Conferência                                                                 #
# --------------------------------------------------------------------------- #

def distance(a: str, b: str) -> int:
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def errors(text: str, heard: str, names: Iterable[str] | None = None) -> int:
    """Letras que saíram diferentes na fala; número trocado vale 100. Nome próprio, ou de `names`, que o reconhecedor
    escreve do jeito dele não conta, desde que algo do tamanho do nome tenha sido dito: nome engolido é erro. Até 1 é
    ruído do reconhecedor; acima disso vale falar de novo."""
    for mail in re.findall(r"[\w.+-]+@[\w.-]+\w", text):  # "ana arroba exemplo ponto com" volta do reconhecedor como "ana.exemplo.com"
        heard = re.sub(r"[^\w\s]+".join(re.split(r"\W+", mail)), mail, heard, flags=re.I)
    text, heard = canonical(text), canonical(heard)
    if not re.search(r"R\$|\brea(?:l|is)\b", text):  # "o Valor com 320,50" volta do reconhecedor como "o valor com R$ 320,50"
        heard = heard.replace("R$", "")
    text, heard = roman(text), roman(heard)
    known = {fold(w) for w in re.findall(r"(?<=[a-zà-ÿ\d,;:)] )[A-ZÀ-Ý][\w-]+", text)} | {fold(w) for k in (names or ()) for w in k.split()}
    a = [fold(w) for w in spoken(text).split() if fold(w)]
    b = [fold(w) for w in spoken(heard).split() if fold(w)]
    wrong = 0 if same_numbers(text, heard) else 100
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        want, got = "".join(a[i1:i2]), "".join(b[j1:j2])
        if tag != "equal" and not (2 * len(got) > len(want) > 0 and all(w in known for w in a[i1:i2])):
            wrong += distance(want, got)
    return wrong


def align(text: str, heard: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Cada palavra do roteiro com o tempo em que foi dita. `heard`: palavras com startMs/endMs, na ordem. Trechos
    escritos de outro jeito ("749" x "setecentos e quarenta e nove") recebem o tempo do trecho inteiro."""
    tokens = [t for t in text.split() if fold(t)]
    heard = [w for w in heard if fold(str(w["word"]))]
    if not tokens or not heard:
        return []
    a, b = [fold(t) for t in tokens], [fold(str(w["word"])) for w in heard]
    times: list[tuple[float, float] | None] = [None] * len(tokens)
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if tag == "equal":
            for k in range(i2 - i1):
                times[i1 + k] = (float(heard[j1 + k]["startMs"]), float(heard[j1 + k]["endMs"]))
        elif tag == "replace":
            t0, t1 = float(heard[j1]["startMs"]), float(heard[j2 - 1]["endMs"])
            weights = [len(a[i]) + 1 for i in range(i1, i2)]
            cur = t0
            for k, wgt in enumerate(weights):
                dur = (t1 - t0) * wgt / sum(weights)
                times[i1 + k] = (cur, cur + dur)
                cur += dur
    for i, tm in enumerate(times):
        if tm is None:  # palavra que o reconhecedor engoliu: entre as vizinhas
            before = next((times[k][1] for k in range(i - 1, -1, -1) if times[k]), float(heard[0]["startMs"]))
            after = next((times[k][0] for k in range(i + 1, len(times)) if times[k]), float(heard[-1]["endMs"]))
            times[i] = (before, max(before, after))
    out, floor = [], 0.0
    for t, (s0, e0) in zip(tokens, times):  # type: ignore[misc]
        floor = max(floor, s0)
        out.append({"word": t, "startMs": round(floor, 1), "endMs": round(max(floor, e0), 1)})
    return out


def demo() -> None:
    for raw, want in {
        "468 registros": "quatrocentos e sessenta e oito registros",
        "1368 inscrições": "mil trezentas e sessenta e oito inscrições",
        "a consulta 48217": "a consulta quarenta e oito mil duzentos e dezessete",
        "1.250 dias": "mil duzentos e cinquenta dias",
        "R$ 1.250,90": "mil duzentos e cinquenta reais e noventa centavos",
        "R$ 900,00": "novecentos reais",
        "R$ 2 milhões": "dois milhões de reais",
        "2,5%": "dois vírgula cinco por cento",
        "o Valor com 1.250,00": "o Valor com mil duzentos e cinquenta",
        "o Valor com 320,50": "o Valor com trezentos e vinte vírgula cinquenta",
        "100,00% e 0,00": "cem por cento e zero",
        "12/05/2026": "doze de maio de dois mil e vinte e seis",
        "às 14:30": "às catorze horas e trinta minutos",
        "123.456.789-09": "um dois três, quatro cinco seis, sete oito nove, zero nove",
        "2ª via": "segunda via",
        "nº 45": "número quarenta e cinco",
        "350 km e 1 kg": "trezentos e cinquenta quilômetros e um quilo",
        "CA-01": "CA zero um",
        "1 tela e 2 abas": "uma tela e duas abas",
        'o botão "Salvar"': "o botão Salvar",
        "sem número": "sem número",
        "O pedido 501 vira 1 pedido com 21 itens": "O pedido quinhentos e um vira um pedido com vinte e um itens",
        "a linha 1 da lista mostra 1 empresa": "a linha um da lista mostra uma empresa",
        "abro a Tabela 2 nas 2 últimas vezes": "abro a Tabela dois nas duas últimas vezes",
        "nas últimas 2 viagens, 2 das 5 salas e 2 sistemas": "nas últimas duas viagens, duas das cinco salas e dois sistemas",
        "1 das 5 salas e 1 dos 5 dias": "uma das cinco salas e um dos cinco dias",
        "Na lista, 1 tela em 2 dias": "Na lista, uma tela em dois dias",
        "a rota 2 nas 22 semanas": "a rota dois nas vinte e duas semanas",
        "O e-mail ana.lima@exemplo.com.br aparece.": "O e-mail ana ponto lima arroba exemplo ponto com ponto bê erre aparece.",
        "Abro https://www.exemplo.com/pedidos/ e baixo relatorio-final.pdf.": "Abro exemplo ponto com barra pedidos e baixo relatorio traço final ponto pdf.",
        "protocolo 2026000457": "protocolo dois zero dois seis, zero zero zero, quatro cinco sete",
        "a parcela 10/12 vence em 10/12/2026": "a parcela dez de doze vence em dez de dezembro de dois mil e vinte e seis",
        "a página 2/5 e a etapa 02/12": "a página dois de cinco e a etapa dois de doze",
        "no dia 20/05/26 ou em 2026-05-20": "no dia vinte de maio de dois mil e vinte e seis ou em vinte de maio de dois mil e vinte e seis",
        "o período 01/2026 do contrato 12/2026": "o período janeiro de dois mil e vinte e seis do contrato doze barra dois mil e vinte e seis",
        "em 30/60/90 dias": "em trinta, sessenta e noventa dias",
        "de -R$ 50,00 para R$ -5,50": "de menos cinquenta reais para menos cinco reais e cinquenta centavos",
        "caiu -5% e subiu +12%": "caiu menos cinco por cento e subiu mais doze por cento",
        "US$ 100,00 e € 1,00": "cem dólares e um euro",
        "R$ 1 bilhão e R$ 350 mil": "um bilhão de reais e trezentos e cinquenta mil reais",
        "R$ 100,00/mês a 80 km/h": "cem reais por mês a oitenta quilômetros por hora",
        "a versão v2.3.1 no IP 192.168.0.1": "a versão v dois ponto três ponto um no IP cento e noventa e dois ponto cento e sessenta e oito ponto zero ponto um",
        "a NF-e 000.123.456 de 1.250.000 itens": "a NF-e zero zero zero, um dois três, quatro cinco seis de um milhão duzentos e cinquenta mil itens",
        "o pedido #4521 e o CID F32.1": "o pedido quatro mil quinhentos e vinte e um e o CID F trinta e dois ponto um",
        "1-20 de 340 registros": "um a vinte de trezentos e quarenta registros",
        "de 10-20 itens na agência 0123-4": "de dez a vinte itens na agência zero um dois três, quatro",
        "o telefone 49 99999-1234": "o telefone quarenta e nove, nove nove nove nove nove, um dois três quatro",
        "ligue +55 (11) 3333-4444 ou 0800 123 4567": "ligue mais cinquenta e cinco, onze, três três três três, quatro quatro quatro quatro ou zero oito zero zero, um dois três, quatro cinco seis sete",
        "o CNPJ 12.345.678/0001-90": "o CNPJ um dois, três quatro cinco, seis sete oito, zero zero zero um, nove zero",
        "o prazo de 48h, das 08:00-18:00": "o prazo de quarenta e oito horas, das oito horas às dezoito horas",
        "em 12h30min ou 01:00:15": "em doze horas e trinta minutos ou uma hora e quinze segundos",
        "de 22 °C a -5ºC": "de vinte e dois graus a menos cinco graus",
        "80 m2, 12 m³ e 5G": "oitenta metros quadrados, doze metros cúbicos e cinco G",
        "a 12ª via e o 21º dia": "a décima segunda via e o vigésimo primeiro dia",
        "1x ou 2x de R$ 50,00": "uma vez ou duas vezes de cinquenta reais",
        "uma imagem 1920x1080, em 16:9": "uma imagem mil novecentos e vinte por mil e oitenta, em dezesseis por nove",
        "o Anexo IV e a fase II, no X": "o Anexo quatro e a fase dois, no X",
        "e/ou PIS/COFINS": "e ou PIS COFINS",
        "a VIVO, a UHE XINGU e o plano XXL": "a VIVO, a UHE XINGU e o plano XXL",
        "R$ 1.000.000,00 em 2.000.000 linhas": "um milhão de reais em dois milhões de linhas",
        "R$ 1.200.000,00 e 3.500.000 linhas": "um milhão e duzentos mil reais e três milhões e quinhentas mil linhas",
        "de 01/05/2026 - 31/05/2026": "de primeiro de maio de dois mil e vinte e seis a trinta e um de maio de dois mil e vinte e seis",
        "nota 4,5/5 pela Lei 13.709/2018": "nota quatro vírgula cinco de cinco pela Lei treze mil setecentos e nove barra dois mil e dezoito",
        # valor abreviado, como nos painéis
        "R$ 1,2 mi e R$ 3 bi": "um vírgula dois milhão de reais e três bilhões de reais",
        "R$ 12,5k, 10k acessos e 2,3M": "doze vírgula cinco mil reais, dez mil acessos e dois vírgula três milhões",
        "R$ 5,789 o litro, ou R$ 99.90": "cinco vírgula setecentos e oitenta e nove reais o litro, ou noventa e nove reais e noventa centavos",
        "vídeo em 4K, tamanho M, 10M e o card MAR-123": "vídeo em quatro K, tamanho M, dez M e o card MAR cento e vinte e três",
        "£ 1.200,00 e U$ 5": "mil e duzentas libras e cinco dólares",
        # o mês escrito: "dez." não é o número dez
        "qua., 30 de dez. de 2026, 15:45": "quarta-feira, trinta de dezembro de dois mil e vinte e seis, quinze horas e quarenta e cinco minutos",
        "dez/26, 01/fev e 5 mai 2026": "dezembro de dois mil e vinte e seis, primeiro de fevereiro e cinco de maio de dois mil e vinte e seis",
        "de jan. a dez. de 2026": "de janeiro a dezembro de dois mil e vinte e seis",
        "Vence em 1 de maio. O mar 5 fica.": "Vence em primeiro de maio. O mar cinco fica.",
        # formato americano sem dúvida: vale em qualquer app
        "$1,250.90 e -$50.00": "mil duzentos e cinquenta dólares e noventa centavos e menos cinquenta dólares",
        "$12,500, $1.2M e $20/month": "doze mil e quinhentos dólares, um vírgula dois milhão de dólares e vinte dólares por mês",
        "2.5% de 1,234,567": "dois vírgula cinco por cento de um milhão duzentos e trinta e quatro mil quinhentos e sessenta e sete",
        "Wed, Dec 30, 2026, 3:45 PM": "quarta-feira, trinta de dezembro de dois mil e vinte e seis, quinze horas e quarenta e cinco minutos",
        "12/30/2026 às 12:05 AM": "trinta de dezembro de dois mil e vinte e seis às zero horas e cinco minutos",
        "12,500 kg em 05/06/2026": "doze vírgula quinhentos quilos em cinco de junho de dois mil e vinte e seis",
        "USD 1,250.90, BRL 80,00 e 1.250,90 EUR": "mil duzentos e cinquenta dólares e noventa centavos, oitenta reais e mil duzentos e cinquenta euros e noventa centavos",
        "4 out of 5, only 5 may be selected": "quatro out of cinco, only cinco may be selected",
        # faixas, fusos e outros jeitos de escrever a data
        "R$ 100-200, R$ 5,00 - R$ 9,00 e R$ 100,00 - 5%": "cem reais a duzentos reais, cinco reais a nove reais e cem reais - cinco por cento",
        "0-17 anos, 2025-2026 e 2-8 °C": "zero a dezessete anos, dois mil e vinte e cinco a dois mil e vinte e seis e dois a oito graus",
        "GMT-3, UTC+1 e (UTC-03:00)": "GMT menos três, UTC mais um e (UTC menos três horas)",
        "30.12.2026 e 30-12-2026": "trinta de dezembro de dois mil e vinte e seis e trinta de dezembro de dois mil e vinte e seis",
        "a safra 2025/26": "a safra dois mil e vinte e cinco barra vinte e seis",
    }.items():
        assert spoken(raw) == want, (raw, spoken(raw))
        assert canonical(canonical(raw)) == canonical(raw), raw
    # os mesmos algarismos em um app em inglês: o ponto e a vírgula trocam de papel, e o mês vem antes do dia
    for raw, want in {
        "12,500 kg em 05/06/2026": "doze mil e quinhentos quilos em seis de maio de dois mil e vinte e seis",
        "1,234 invoices em 12/30/26": "mil duzentos e trinta e quatro invoices em trinta de dezembro de dois mil e vinte e seis",
        "vence em 5/6, a parcela 3/12 e a nota 4/5": "vence em seis de maio, a parcela três de doze e a nota quatro de cinco",
        "May 5, 2026": "cinco de maio de dois mil e vinte e seis",
    }.items():
        assert spoken(raw, None, "en-US") == want, (raw, spoken(raw, None, "en-US"))
    assert spoken("1,234 em 05/06/2026", None, "en-GB") == "mil duzentos e trinta e quatro em cinco de junho de dois mil e vinte e seis"
    assert spoken("O Orbit abre", {"Orbit": "Órbit"}) == "O Órbit abre"

    for text, want in {
        "tabela 468": [468], "quatrocentos e sessenta e oito": [468], "460 e 8": [460, 8], "quatrocentos e sessenta, 8": [460, 8],
        "quarenta e oito mil duzentos e dezessete": [48217], "48.217": [48217], "mil e duzentos": [1200], "um aviso e 1 tela": [],
        "vinte e uma linhas": [21], "dois mil e vinte e seis": [2026], "doze de maio": [12, 5], "dois ou três": [2, 3], "dois milhões e trezentos mil": [2300000],
        "2 milhões e 300 mil": [2300000], "R$ 2 milhões em 12 meses": [2000000, 12], "vários milhões": [], "mil": [1000], "cem mil e duzentos": [100200],
        "2 mil e 15 itens": [2015], "a 749 e 2 empresas": [749, 2], "zero erros": [0], "1º item e 5 telas": [5], "cinco mil, seis mil": [5000, 6000],
    }.items():
        assert values(text) == want, (text, values(text))
    say = "A tabela básica 468 cobra R$ 100,00 por item."
    assert errors(say, "A tabela básica 468 cobra 100 reais por item.") == 0
    assert errors(say, "A tabela é básica 460 e 8 cobras 100 reais por item.") > 99  # número partido em dois, como uma voz já falou
    assert errors(say, "A tabela básica 308 cobra cem reais por item.") > 99
    assert errors("Informo o CPF 123.456.789-09 e salvo.", "Informo o CPF 123.456.789-09 e salvo.") == 0
    assert errors("Informo o CPF 123.456.789-09 e salvo.", "Informo o CPF 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 9 e salvo.") == 0
    assert errors("Informo o CPF 123.456.789-09 e salvo.", "Informo o CPF 123.456.789-08 e salvo.") > 99
    assert errors("Preencho o Valor com 1.250,00.", "Preencho o valor com R$ 1.250.") == 0
    assert errors("Preencho o Valor com 320,50.", "Preencho o valor com R$ 320,50.") == 0
    assert errors("O item custa 100 reais.", "O item custa R$ 100.") == 0
    assert errors("Clico em Salvar.", "Clico em.") > 2 and errors("No menu Vendas, eu abro Pedidos.", "No menu, eu abro Pedidos.") > 2  # nome engolido
    assert errors("Clico em Mark as paid, e a lista muda.", "Clico em marcas page, e a lista muda.", ["Mark", "as", "paid"]) == 0
    assert errors("O total é $1,250.90.", "O total é 1.250 dólares e 90 centavos.") == 0
    assert errors("O total é $1,250.90.", "O total é US$ 1.250,90.") == 0
    assert errors("A receita é de R$ 1,2 mi.", "A receita é de 1,2 milhão de reais.") == 0
    assert errors("A receita é de R$ 1,2 mi.", "A receita é de R$ 1,20.") > 99
    assert errors("Vence em 30 de dez. de 2026.", "Vence em 30 de dezembro de 2026.") == 0
    assert errors("O item custa R$ 100,00.", "O item custa 100.") > 1  # sem dizer "reais"
    assert errors("O desconto é de 12,5%.", "O desconto é de 12,5 por cento.") == 0
    assert errors("O chamado INC009378 abre.", "O chamado INC 0 0 9 3 7 8 abre.") < 100
    assert errors("Ligo para (51) 94265-4265.", "Ligo para cinquenta e um, nove quatro dois seis cinco, 4265.") < 100
    assert errors("Abro o Anexo IV e a parcela 3/12.", "Abro o anexo 4 e a parcela 3 de 12.") == 0
    assert errors("O saldo fica em -R$ 50,00.", "O saldo fica em R$ 50.") > 1  # sem dizer "menos"
    assert errors("O e-mail é ana@exemplo.com.", "O e-mail é ana arroba exemplo.com.") == 0
    assert errors("O e-mail é ana.lima@exemplo.com.br.", "O e-mail é ana.lima.exemplo.com.br.") == 0
    assert errors("O e-mail é ana@exemplo.com.", "O e-mail é ana exemplo.com.") > 1  # sem dizer "arroba"
    assert errors("Abro a página Vitalux e confirmo o cadastro.", "Abro a página Vitalucs e confirmo o cadastro.") == 0
    assert errors("Abro a empresa e confirmo o cadastro.", "Abro a imprensa e confirmo o cadastro.") > 1

    at = [{"word": w, "startMs": i * 400.0, "endMs": i * 400 + 350.0} for i, w in enumerate("A tabela setecentos e quarenta e nove aparece com o email inválido".split())]
    out = align("A tabela 749 aparece, com o e-mail inválido.", at)
    assert [w["word"] for w in out] == "A tabela 749 aparece, com o e-mail inválido.".split()
    assert (out[2]["startMs"], out[2]["endMs"]) == (800.0, 2750.0), out[2]  # o número recebe o tempo do trecho inteiro
    assert out[6]["startMs"] == 4000.0
    assert all(x["startMs"] <= y["startMs"] for x, y in zip(out, out[1:]))
    # valores sorteados: nenhum algarismo chega à voz, e a conferência aceita o que ela mesma mandou falar
    import random

    rnd = random.Random(7)
    big, small = (lambda: f"{rnd.randint(1, 10**rnd.randint(1, 7)):,}".replace(",", ".")), (lambda a, b: f"{rnd.randint(a, b):02d}")
    shapes = {
        "R$ {},{}": (big, lambda: small(0, 99)), "-R$ {}": (big,), "{},{}%": (big, lambda: rnd.randint(1, 9)), "{}%": (big,), "{} linhas": (big,),
        "{}/{}/2026": (lambda: small(1, 28), lambda: small(1, 12)), "{}:{}": (lambda: small(0, 23), lambda: small(0, 59)), "{}/2026": (big,), "#{}": (lambda: rnd.randint(1, 10**6),),
        "INC{}": (lambda: f"{rnd.randint(0, 10**6):07d}",), "{}-{}": (lambda: small(0, 10**6), lambda: small(0, 99)), "({}) 9{}-{}": (lambda: small(11, 99), lambda: small(1000, 9999), lambda: small(1000, 9999)),
        "v{}.{}": (lambda: rnd.randint(0, 20), lambda: rnd.randint(0, 20)), "{}x": (lambda: rnd.randint(1, 48),), "{} km": (big,), "{}ª": (lambda: rnd.randint(1, 99),), "US$ {}": (big,),
        "${}.{}": (lambda: f"{rnd.randint(1, 10**7):,}", lambda: small(0, 99)), "R$ {},{} mi": (lambda: rnd.randint(1, 999), lambda: rnd.randint(1, 9)), "{}:{} PM": (lambda: rnd.randint(1, 12), lambda: small(0, 59)),
        "{} de {}. de 2026": (lambda: rnd.randint(1, 28), lambda: rnd.choice("jan fev mar abr mai jun jul ago set out nov dez".split())),
    }
    for _ in range(40):
        for shape, parts in shapes.items():
            line = f"O campo mostra {shape.format(*(part() for part in parts))} na tela."
            assert not re.search(r"\d", spoken(line)) and errors(line, line) == 0 and errors(line, spoken(line)) < 100, (line, spoken(line))
    print("ok")


if __name__ == "__main__":
    demo()
