#!/usr/bin/env python3
"""
Статическая сверка механизма onCodeUpgrade (upgrade-code skill, раздел 2, пять правил).
Проверяет .sol-файл на соответствие ABI без единой транзакции в блокчейн.

Использование:
    python3 check_migration.py КОНТРАКТ.sol КОНТРАКТ.abi.json
"""
import json, re, sys

BUILTIN_PREFIXES = ("uint", "int", "address", "bool", "bytes", "string", "cell", "TvmCell")

def find_function_body(src, name_pattern):
    m = re.search(name_pattern, src)
    if not m:
        return None
    brace = src.index("{", m.end())
    depth = 0
    i = brace
    while i < len(src):
        if src[i] == "{":
            depth += 1
        elif src[i] == "}":
            depth -= 1
            if depth == 0:
                return src[m.start():i+1]
        i += 1
    return None

def balanced_call_args(text, call_prefix):
    """Найти call_prefix( ... ) с учётом вложенных скобок, вернуть содержимое."""
    idx = text.index(call_prefix)
    start = idx + len(call_prefix) - 1  # позиция '('
    depth = 0
    i = start
    while i < len(text):
        if text[i] == "(":
            depth += 1
        elif text[i] == ")":
            depth -= 1
            if depth == 0:
                return text[start+1:i]
        i += 1
    raise ValueError(f"Не нашёл закрывающую скобку для {call_prefix}")

def split_top_level(s, sep=","):
    parts, depth, cur = [], 0, ""
    for ch in s:
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
        if ch == sep and depth == 0:
            parts.append(cur.strip())
            cur = ""
        else:
            cur += ch
    if cur.strip():
        parts.append(cur.strip())
    return parts

def split_arrow_top_level(s):
    """Разделить 'K => V' по СТРЕЛКЕ ВЕРХНЕГО УРОВНЯ (внутри может быть вложенный mapping)."""
    depth = 0
    i = 0
    while i < len(s) - 1:
        if s[i] in "([{":
            depth += 1
        elif s[i] in ")]}":
            depth -= 1
        elif depth == 0 and s[i] == "=" and s[i+1] == ">":
            return s[:i].strip(), s[i+2:].strip()
        i += 1
    raise ValueError(f"Не нашёл '=>' верхнего уровня в: {s}")

def sol_type_to_abi(t):
    """Solidity-тип -> тип в формате секции fields ABI. Рекурсивно, т.к.
    значение mapping'а само может быть mapping'ом или массивом."""
    t = t.strip()
    if t.startswith("mapping"):
        inner = t[t.index("(")+1:t.rindex(")")]
        k, v = split_arrow_top_level(inner)
        return f"map({sol_type_to_abi(k)},{sol_type_to_abi(v)})"
    if t.endswith("[]"):
        return sol_type_to_abi(t[:-2]) + "[]"
    if t == "TvmCell":
        return "cell"           # в ABI ячейка называется cell, не TvmCell
    if t.startswith(BUILTIN_PREFIXES):
        return t
    return "tuple"              # пользовательская структура

def main(sol_path, abi_path, packer="upgradeCode"):
    src = open(sol_path).read()
    abi = json.load(open(abi_path))
    fields = abi["fields"]

    errors, warnings, oks = [], [], []

    # 1. Ожидаемый список: все поля кроме _timestamp/_constructorFlag (их resetStorage не трогает)
    expected = [f for f in fields if f["name"] not in ("_timestamp", "_constructorFlag")]
    expected_names = [f["name"] for f in expected]
    expected_types = [f["type"] for f in expected]

    # 2. Тело upgradeCode
    body_up = find_function_body(src, r"function\s+" + packer + r"\s*\(\s*TvmCell\s+newcode\s*\)")
    if not body_up:
        errors.append(f"Не найдена function {packer}(TvmCell newcode) — проверка невозможна.")
        report(errors, warnings, oks); return 1

    if "abi.encode(" not in body_up:
        errors.append(f"{packer} НЕ пакует состояние (нет abi.encode) — категория (B) не поддерживается этим кодом.")
        report(errors, warnings, oks); return 1

    encode_raw = balanced_call_args(body_up, "abi.encode(")
    encode_args = split_top_level(encode_raw)
    encode_names = ["_pubkey" if a.replace(" ", "") == "tvm.pubkey()" else a for a in encode_args]

    if encode_names == expected_names:
        oks.append(f"Список в abi.encode() СОВПАДАЕТ с ABI fields: {len(encode_names)} переменных, порядок верный.")
    else:
        missing = [n for n in expected_names if n not in encode_names]
        extra = [n for n in encode_names if n not in expected_names]
        if missing:
            errors.append(f"В abi.encode() ОТСУТСТВУЮТ переменные (данные будут потеряны): {missing}")
        if extra:
            errors.append(f"В abi.encode() ЛИШНИЕ/неопознанные элементы: {extra}")
        if not missing and not extra and encode_names != expected_names:
            errors.append(f"Переменные те же, но ПОРЯДОК разный.\n  Ожидался: {expected_names}\n  Реально:  {encode_names}")

    # 3. Тело onCodeUpgrade
    body_dn = find_function_body(src, r"function\s+onCodeUpgrade\s*\(\s*TvmCell\s+\w+\s*\)\s*private\s*functionID\s*\(\s*2\s*\)")
    if not body_dn:
        errors.append("Не найдена function onCodeUpgrade(TvmCell ...) private functionID(2) — сигнатура неверна или отсутствует.")
        report(errors, warnings, oks); return 1
    oks.append("onCodeUpgrade объявлена как private functionID(2) — старый код найдёт её по фиксированному id.")

    if "tvm.resetStorage()" in body_dn:
        oks.append("tvm.resetStorage() присутствует.")
    else:
        errors.append("В onCodeUpgrade НЕТ tvm.resetStorage() — старая раскладка не будет стёрта, апгрейд, скорее всего, не пройдёт компиляцию или сломает контракт.")

    if "abi.decode(" not in body_dn:
        errors.append("В onCodeUpgrade нет abi.decode — данные не распаковываются.")
        report(errors, warnings, oks); return 1

    decode_raw = balanced_call_args(body_dn, "abi.decode(")
    decode_parts = split_top_level(decode_raw)
    # decode_parts[0] = "state", далее "(T1, T2, ...)"
    types_blob = decode_raw[decode_raw.index("(")+1: decode_raw.rindex(")")]
    decode_types_raw = split_top_level(types_blob)
    decode_types = [sol_type_to_abi(t) for t in decode_types_raw]

    if decode_types == expected_types:
        oks.append(f"Типы в abi.decode() СОВПАДАЮТ с ABI fields по порядку: {len(decode_types)} типов.")
    else:
        if len(decode_types) != len(expected_types):
            errors.append(f"Число типов в abi.decode() ({len(decode_types)}) != числа полей в ABI ({len(expected_types)}).")
        mism = [(i, e, d) for i, (e, d) in enumerate(zip(expected_types, decode_types)) if e != d]
        if mism:
            errors.append("Расхождение типов по позициям (индекс, ожидалось из ABI, реально в decode): " + str(mism))

    # 4. Имена в деструктуризации-кортеже перед "= abi.decode" — ищем балансом
    # скобок (не регуляркой: похожий паттерн уже вызывал катастрофический
    # backtracking на длинном теле функции).
    dest_names = []
    idx_eq = body_dn.index("= abi.decode")
    close_idx = body_dn.rindex(")", 0, idx_eq)
    depth = 0
    open_idx = None
    i = close_idx
    while i >= 0:
        if body_dn[i] == ")":
            depth += 1
        elif body_dn[i] == "(":
            depth -= 1
            if depth == 0:
                open_idx = i
                break
        i -= 1
    if open_idx is not None:
        tuple_text = body_dn[open_idx+1:close_idx]
        for entry in split_top_level(tuple_text):
            dest_names.append(entry.strip().split()[-1])
    if len(dest_names) != len(expected_names):
        errors.append(f"Число переменных в деструктуризации ({len(dest_names)}) != числа полей ABI ({len(expected_names)}).")
    else:
        oks.append(f"Число временных переменных при распаковке совпадает с числом полей: {len(dest_names)}.")

    # 5. Присвоения после распаковки — покрытие каждого поля
    after_decode = body_dn[body_dn.index("abi.decode"):]
    assign_lines = re.findall(r"^\s*([A-Za-z_]\w*)\s*=\s*[^=][^;]*;", after_decode, re.M)
    covered = set(assign_lines)
    setpubkey_calls = re.findall(r"tvm\.setPubkey\s*\(\s*(\w+)\s*\)", after_decode)

    missing_assign = []
    for name in expected_names:
        if name == "_pubkey":
            if setpubkey_calls:
                continue
            else:
                missing_assign.append("_pubkey (нет вызова tvm.setPubkey!)")
        elif name not in covered:
            missing_assign.append(name)

    if missing_assign:
        errors.append(f"Эти переменные распакованы, но НИКУДА не присвоены после resetStorage — данные будут молча потеряны: {missing_assign}")
    else:
        oks.append("Каждая распакованная переменная присваивается обратно в state — ни одна не потеряна.")

    if setpubkey_calls and dest_names and setpubkey_calls[0] != dest_names[0]:
        warnings.append(f"tvm.setPubkey() получает '{setpubkey_calls[0]}', а _pubkey стоит на позиции 0 деструктуризации ('{dest_names[0]}') — проверить вручную, что это одна и та же переменная.")

    # 6. codeVersion — инкремент
    cv_match = re.search(r"codeVersion\s*=\s*(\w+)\s*\+\s*1\s*;", after_decode)
    if cv_match:
        oks.append(f"codeVersion увеличивается внутри onCodeUpgrade ({cv_match.group(1)} + 1) — до этой строки контракт продолжит работать по-старому, если апгрейд прервётся раньше.")
    else:
        warnings.append("Не нашёл паттерн 'codeVersion = X + 1;' внутри onCodeUpgrade — проверить вручную, что счётчик версии инкрементируется ВНУТРИ этой функции (не в upgradeCode, где строка после вызова уже не выполнится).")

    report(errors, warnings, oks)
    return 1 if errors else 0

def report(errors, warnings, oks):
    print("=== OK ===")
    for o in oks: print(" ✅", o)
    if warnings:
        print("\n=== ПРОВЕРИТЬ ВРУЧНУЮ ===")
        for w in warnings: print(" ⚠️ ", w)
    if errors:
        print("\n=== ОШИБКИ ===")
        for e in errors: print(" ❌", e)
        print(f"\nИТОГ: {len(errors)} ошибок — механизм НЕ готов к использованию.")
    else:
        print(f"\nИТОГ: ошибок нет ({len(warnings)} пунктов на ручную проверку).")

if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else "upgradeCode"))
