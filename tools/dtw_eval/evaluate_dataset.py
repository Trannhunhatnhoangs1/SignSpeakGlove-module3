"""Audit CSVs, select training medoids, export C templates and test the C DTW core.

Standard-library-only Python 3; gcc must be on PATH. All outputs stay in dtw/.
Run: python dtw/evaluate_dataset.py
"""
import argparse
import csv
import ctypes as ct
import hashlib
import json
import math
from pathlib import Path
import random
import statistics
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]  # thư mục gốc dự án
DATA = HERE / 'datasets'  # chép 490 file CSV từ repo DATN vào đây
SOURCE = ROOT / 'SignSpeakGloveFirmware' / 'src' / 'module2'
BRIDGE = HERE / 'eval_bridge.c'
CHANNELS = ['flex1_thumb', 'flex2_index', 'flex3_mid', 'flex4_ring', 'flex5_pinky',
            'acc_x', 'acc_y', 'acc_z', 'gyro_x', 'gyro_y', 'gyro_z']
Frame = ct.c_float * 11


class Config(ct.Structure):
    _fields_ = [('channel_scale', ct.c_float * 11), ('channel_weight', ct.c_float * 11),
                ('min_progress', ct.c_float), ('exit_progress', ct.c_float),
                ('max_distance', ct.c_float), ('min_margin', ct.c_float),
                ('min_frames', ct.c_uint16), ('stable_frames', ct.c_uint16)]


class Template(ct.Structure):
    _fields_ = [('label_id', ct.c_int32), ('length', ct.c_uint16), ('frames', ct.POINTER(Frame))]


class Result(ct.Structure):
    _fields_ = [('label_id', ct.c_int32), ('distance', ct.c_float),
                ('second_label_id', ct.c_int32), ('second_distance', ct.c_float),
                ('margin', ct.c_float), ('progress', ct.c_float),
                ('frames_seen', ct.c_uint16), ('reference_end', ct.c_uint16),
                ('accepted', ct.c_bool), ('early_exit', ct.c_bool)]


def load_csv(path):
    with path.open(newline='', encoding='utf-8-sig') as f:
        reader = csv.DictReader(f)
        if reader.fieldnames is None:
            raise ValueError('empty CSV')
        if reader.fieldnames != ['frame', 'time_ms'] + CHANNELS:
            raise ValueError('unexpected columns')
        rows = list(reader)
    if not 1 <= len(rows) <= 75:
        raise ValueError(f'unsupported length: {len(rows)} (expected 1..75)')
    frames = []
    for i, row in enumerate(rows):
        if int(row['frame']) != i or int(row['time_ms']) != i * 20:
            raise ValueError(f'noncontiguous frame/time at row {i}')
        frame = Frame(*(float(row[c]) for c in CHANNELS))
        if not all(math.isfinite(x) for x in frame):
            raise ValueError(f'nonfinite float32 at row {i}')
        if not all(0 <= x <= 1 for x in frame[:5]):
            raise ValueError(f'flex outside [0,1] at row {i}')
        frames.append(frame)
    return (Frame * len(frames))(*frames)


def relative(path):
    return path.relative_to(ROOT).as_posix()


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + '\n', encoding='utf-8')


def audit_dataset(seed):
    groups = {p.name: sorted(p.glob('*.csv')) for p in sorted((DATA / 'tu_the_tinh').iterdir()) if p.is_dir()}
    for folder in sorted(DATA.iterdir()):
        if folder.is_dir() and folder.name != 'tu_the_tinh':
            paths = sorted(folder.glob('*.csv'))
            if paths:
                if folder.name in groups:
                    raise ValueError(f'Duplicate static/dynamic label: {folder.name}')
                groups[folder.name] = paths
    arrays, invalid, duplicates, seen = {}, [], [], {}
    for label, paths in groups.items():
        unique = []
        for path in paths:
            try:
                data = load_csv(path)
            except (ValueError, KeyError, TypeError, OverflowError) as error:
                invalid.append(dict(sample=relative(path), reason=str(error)))
                continue
            digest = hashlib.sha256(bytes(data)).hexdigest()
            if digest in seen:
                old_label, old_path = seen[digest]
                if old_label != label:
                    raise ValueError(f'Identical data has conflicting labels: {old_path}, {path}')
                duplicates.append(dict(sample=relative(path), duplicate_of=relative(old_path)))
                continue
            seen[digest] = (label, path)
            arrays[path] = data
            unique.append(path)
        groups[label] = unique
    train, test = {}, {}
    rng = random.Random(seed)
    for label, paths in groups.items():
        shuffled = paths.copy()
        rng.shuffle(shuffled)
        cut = len(paths) * 3 // 4
        if not 0 < cut < len(paths):
            raise ValueError(f'{label}: insufficient unique recordings to split')
        train[label], test[label] = sorted(shuffled[:cut]), sorted(shuffled[cut:])
    return groups, arrays, invalid, duplicates, train, test


class Matcher:
    def __init__(self, lib, config, samples):
        self.lib = lib
        self.samples = samples  # Own arrays throughout matcher lifetime.
        self.bank = (Template * len(samples))(*[
            Template(i, len(data), data) for i, data in enumerate(samples)])
        self.ptr = lib.eval_create(self.bank, len(samples), ct.byref(config))
        if not self.ptr:
            raise ValueError('C matcher init failed (check config and max 32 templates)')

    def close(self):
        if self.ptr:
            self.lib.eval_destroy(self.ptr)
            self.ptr = None

    def run(self, frames):
        self.lib.eval_reset(self.ptr)
        result, first_exit = Result(), None
        for frame in frames:
            if not self.lib.eval_push(self.ptr, frame, ct.byref(result)):
                raise ValueError('C matcher rejected frame')
            if result.early_exit and first_exit is None:
                first_exit = Result.from_buffer_copy(result)
        return result, first_exit


def select_medoids(lib, config, train, arrays):
    selected = {}
    for label, paths in train.items():
        totals = [0.0] * len(paths)
        for i in range(len(paths)):
            for j in range(i + 1, len(paths)):
                a, b = arrays[paths[i]], arrays[paths[j]]
                ab = lib.eval_pair_distance(a, len(a), b, len(b), ct.byref(config))
                ba = lib.eval_pair_distance(b, len(b), a, len(a), ct.byref(config))
                if not math.isfinite(ab + ba):
                    raise ValueError(f'Nonfinite training distance for {label}')
                distance = (ab + ba) / 2
                totals[i] += distance
                totals[j] += distance
        selected[label] = paths[min(range(len(paths)), key=lambda i: (totals[i], str(paths[i])))]
    return selected


def evaluate(lib, config, labels, selected, test, arrays, output):
    matcher = Matcher(lib, config, [arrays[selected[label]] for label in labels])
    records = []
    try:
        for label in labels:
            for path in test[label]:
                final, early = matcher.run(arrays[path])
                decision = early if early is not None else final
                prediction = labels[decision.label_id] if decision.accepted else 'REJECT'
                second = labels[decision.second_label_id] if decision.second_label_id >= 0 else 'NONE'
                records.append(dict(sample=relative(path), expected=label,
                                    prediction=prediction, correct=prediction == label,
                                    best_candidate=labels[decision.label_id], second_candidate=second,
                                    distance=decision.distance, second_distance=decision.second_distance,
                                    margin=decision.margin, progress=decision.progress,
                                    early=early is not None, decision_frames=decision.frames_seen,
                                    total_frames=len(arrays[path]),
                                    decision_time_ms=(decision.frames_seen - 1) * 20,
                                    saved_ms=(len(arrays[path]) - decision.frames_seen) * 20,
                                    final_prediction=labels[final.label_id] if final.accepted else 'REJECT'))
    finally:
        matcher.close()
    output.mkdir(parents=True, exist_ok=True)
    with (output / 'predictions.csv').open('w', newline='', encoding='utf-8') as f:
        writer = csv.DictWriter(f, fieldnames=list(records[0]))
        writer.writeheader()
        writer.writerows(records)
    matrix = {label: {p: 0 for p in labels + ['REJECT']} for label in labels}
    for row in records:
        matrix[row['expected']][row['prediction']] += 1
    with (output / 'confusion_matrix.csv').open('w', newline='', encoding='utf-8') as f:
        writer = csv.writer(f)
        writer.writerow(['expected/predicted'] + labels + ['REJECT'])
        for label, counts in matrix.items():
            writer.writerow([label] + list(counts.values()))
    summary = dict(samples=len(records), correct=sum(r['correct'] for r in records),
                   rejected=sum(r['prediction'] == 'REJECT' for r in records),
                   early_exits=sum(r['early'] for r in records),
                   wrong_early_exits=sum(r['early'] and not r['correct'] for r in records),
                   final_correct=sum(r['final_prediction'] == r['expected'] for r in records),
                   mean_saved_ms=statistics.mean(r['saved_ms'] for r in records),
                   per_label={label: dict(correct=sum(r['correct'] for r in records if r['expected'] == label),
                                          total=sum(r['expected'] == label for r in records)) for label in labels},
                   templates={label: relative(selected[label]) for label in labels})
    write_json(output / 'summary.json', summary)
    return summary


def export_templates(selected, arrays):
    lines = ['/* Generated by dtw/evaluate_dataset.py; training medoids only. */',
             '#include "dtw_templates.h"', '']
    entries = []
    for i, (label, path) in enumerate(selected.items()):
        data = arrays[path]
        lines += [f'/* {label}: {relative(path)}; SHA256 {hashlib.sha256(path.read_bytes()).hexdigest()} */',
                  f'static const DtwFrame template_{i}[{len(data)}] = {{']
        for frame in data:
            values = []
            for value in frame:
                token = format(value, '.9g')
                if '.' not in token and 'e' not in token:
                    token += '.0'
                values.append(token + 'f')
            lines.append('    {' + ', '.join(values) + '},')
        lines += ['};', '']
        entries.append(f'    {{{i}, {len(data)}, template_{i}}},')
    lines += ['const DtwTemplate dtw_templates[] = {', *entries, '};',
              'const uint16_t dtw_template_count = sizeof(dtw_templates) / sizeof(dtw_templates[0]);',
              'const char *const dtw_label_names[] = {',
              *[f'    "{label}",' for label in selected], '};',
              'const uint16_t dtw_label_count = sizeof(dtw_label_names) / sizeof(dtw_label_names[0]);', '',
              'const char *dtw_label_name(int32_t label_id) {',
              '    return label_id >= 0 && label_id < dtw_label_count ? dtw_label_names[label_id] : "NONE";',
              '}', '']
    (SOURCE / 'dtw_templates.c').write_text('\n'.join(lines), encoding='utf-8')


def bind(lib):
    lib.eval_default_config.argtypes = [ct.POINTER(Config)]
    lib.eval_default_config.restype = None
    lib.eval_matcher_size.argtypes = []
    lib.eval_matcher_size.restype = ct.c_size_t
    lib.eval_create.argtypes = [ct.POINTER(Template), ct.c_uint16, ct.POINTER(Config)]
    lib.eval_create.restype = ct.c_void_p
    lib.eval_destroy.argtypes = [ct.c_void_p]
    lib.eval_destroy.restype = None
    lib.eval_reset.argtypes = [ct.c_void_p]
    lib.eval_reset.restype = None
    lib.eval_push.argtypes = [ct.c_void_p, ct.POINTER(ct.c_float), ct.POINTER(Result)]
    lib.eval_push.restype = ct.c_int
    lib.eval_pair_distance.argtypes = [ct.POINTER(Frame), ct.c_uint16, ct.POINTER(Frame), ct.c_uint16, ct.POINTER(Config)]
    lib.eval_pair_distance.restype = ct.c_float


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--seed', type=int, default=20261119)
    args = parser.parse_args()
    output = HERE / 'evaluation'
    output.mkdir(parents=True, exist_ok=True)
    groups, arrays, invalid, duplicates, train, test = audit_dataset(args.seed)
    write_json(output / 'invalid_samples.json', invalid)
    write_json(output / 'duplicate_samples.json', duplicates)
    print(f'{len(arrays)} unique recordings; excluded {len(invalid)} invalid files, {len(duplicates)} duplicates.', flush=True)
    manifest = dict(seed=args.seed, split='recording-level 75% train / 25% test per label',
                    train={label: list(map(relative, paths)) for label, paths in train.items()},
                    test={label: list(map(relative, paths)) for label, paths in test.items()},
                    source_sha256={relative(p): hashlib.sha256(p.read_bytes()).hexdigest()
                                   for p in [SOURCE / 'open_end_dtw.c', SOURCE / 'open_end_dtw.h',
                                             SOURCE / 'dtw_types.h', SOURCE / 'dtw_config.h',
                                             BRIDGE, Path(__file__).resolve()]},
                    data_sha256={relative(p): hashlib.sha256(p.read_bytes()).hexdigest() for p in arrays})
    write_json(output / 'split.json', manifest)
    with tempfile.TemporaryDirectory(prefix='signspeak_dtw_') as tmp:
        dll = Path(tmp) / 'dtw_eval.dll'
        subprocess.run(['gcc', '-std=c99', '-O2', '-Wall', '-Wextra', '-Werror', '-pedantic', '-shared',
                        '-I', str(SOURCE), str(SOURCE / 'open_end_dtw.c'), str(BRIDGE),
                        '-lm', '-o', str(dll)], check=True)
        lib = ct.CDLL(str(dll))
        try:
            bind(lib)
            config = Config()
            lib.eval_default_config(ct.byref(config))
            config_json = {name: list(getattr(config, name)) if name.startswith('channel_') else getattr(config, name)
                           for name, _ in Config._fields_}
            write_json(output / 'config.json', config_json)
            selected = select_medoids(lib, config, train, arrays)
            summaries = {}
            static_labels = sorted(p.name for p in (DATA / 'tu_the_tinh').iterdir() if p.is_dir())
            dynamic_labels = sorted(set(groups) - set(static_labels))
            for name, labels in [('letters', static_labels), ('dynamic', dynamic_labels),
                                 ('mixed_experimental', sorted(groups))]:
                summaries[name] = evaluate(lib, config, labels, selected, test, arrays, output / name)
                print(name, json.dumps({k: v for k, v in summaries[name].items() if k not in ('per_label', 'templates')}), flush=True)
            matcher_bytes = lib.eval_matcher_size()
            # ID map in C matches the sorted mixed experiment, never evaluation order of a subset.
            export_templates({label: selected[label] for label in sorted(selected)}, arrays)
        finally:
            if hasattr(ct, 'windll'):
                import _ctypes
                _ctypes.FreeLibrary(lib._handle)
    lines = ['# Open-end Early-exit DTW: dataset evaluation', '',
             f'Unique valid recordings: {len(arrays)}. Excluded {len(invalid)} invalid files and {len(duplicates)} duplicates.',
             f'Host sizeof(DtwMatcher): {matcher_bytes} bytes (target ABI may differ).', '',
             'One training medoid per label, symmetric full-reference DTW for medoid selection.',
             'No threshold tuning on held-out samples. First early-exit is the operational decision;',
             'if none, use final accepted result. Continue replay only for final-result comparison.', '',
             '| Experiment | Correct | Rejected | Early exits | Wrong early exits | Mean saved ms (all samples) |',
             '|---|---:|---:|---:|---:|---:|']
    for name, s in summaries.items():
        lines.append(f"| {name} | {s['correct']}/{s['samples']} ({s['correct']/s['samples']:.1%}) | {s['rejected']} | {s['early_exits']} | {s['wrong_early_exits']} | {s['mean_saved_ms']:.1f} |")
    lines += ['', '## Per-label accuracy', '', '| Label | Letters | Dynamic | Mixed experimental |', '|---|---:|---:|---:|']
    for label in sorted(groups):
        cells = []
        for name in summaries:
            counts = summaries[name]['per_label'].get(label)
            cells.append(f"{counts['correct']}/{counts['total']}" if counts else '-')
        lines.append(f'| {label} | ' + ' | '.join(cells) + ' |')
    lines += ['', '## Limits', '',
              '- Recording-level split: no subject/session IDs. This does not prove performance on new users or sessions.',
              '- Already-cut CSV windows: timing is relative to CSV start, not real onset; no ESP32 timing measurement.',
              '- No unknown/rest/transition recordings: rejection counts do not establish unknown-detection accuracy.',
              '- Mixed static/dynamic bank is experimental; live segmentation is not evaluated.',
              '- Weighting is fixed. No adaptive weights, band/slope constraints, n-gram or BLE. The firmware is outside this offline evaluation.',
              '- If this holdout is used for tuning, it becomes validation data; collect a fresh final test set.', '']
    (output / 'REPORT.md').write_text('\n'.join(lines), encoding='utf-8')


if __name__ == '__main__':
    main()
