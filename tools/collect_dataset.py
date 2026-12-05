"""Thu cua so cu chi gan nhat tu Module 1 qua lenh Serial d."""
import argparse
import csv
import math
from pathlib import Path
import re
import time

HEADER = 'frame,time_ms,flex1_thumb,flex2_index,flex3_mid,flex4_ring,flex5_pinky,acc_x,acc_y,acc_z,gyro_x,gyro_y,gyro_z'
START = re.compile(r'^--- CSV DUMP CU CHI GAN NHAT \(DO DAI: (\d+) KHUNG = \d+ ms\) ---$')
END = '--- HET DU LIEU CSV ---'


def parse_dump(lines):
    if len(lines) < 3 or not (match := START.fullmatch(lines[0])) or lines[1] != HEADER or lines[-1] != END:
        raise ValueError('CSV thieu dau moc hoac tieu de')
    count = int(match.group(1))
    if not 15 <= count <= 75 or len(lines) != count + 3:
        raise ValueError('So khung khong hop le hoac du lieu chua day du')
    rows = []
    for index, line in enumerate(lines[2:-1]):
        fields = line.split(',')
        try:
            if len(fields) != 13 or int(fields[0]) != index or int(fields[1]) != index * 20:
                raise ValueError
            values = [float(x) for x in fields[2:]]
            if not all(math.isfinite(x) for x in values) or not all(0 <= x <= 1 for x in values[:5]):
                raise ValueError
        except ValueError:
            raise ValueError(f'Khung {index} khong hop le') from None
        rows.append(fields)
    return rows


def save_sample(root, label, rows):
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,64}', label) or label.upper() in {'CON', 'PRN', 'AUX', 'NUL', *(f'COM{i}' for i in range(1, 10)), *(f'LPT{i}' for i in range(1, 10))}:
        raise ValueError('Nhan chi gom chu khong dau, so, dau gach ngang hoac gach duoi')
    directory = root / label
    directory.mkdir(parents=True, exist_ok=True)
    for number in range(1, 10000):
        path = directory / f'sample_{number:02d}.csv'
        try:
            with path.open('x', newline='', encoding='utf-8') as output:
                writer = csv.writer(output)
                writer.writerow(HEADER.split(','))
                writer.writerows(rows)
            return path
        except FileExistsError:
            continue
    raise ValueError('Da het ten file mau')


def main():
    parser = argparse.ArgumentParser(description='Thu mau cua so cu chi Module 1')
    parser.add_argument('--port', required=True, help='Cong Serial, vi du COM6')
    parser.add_argument('--baud', type=int, default=115200)
    parser.add_argument('--label', help='Nhan khong dau; neu bo trong se duoc hoi')
    args = parser.parse_args()
    label = args.label or input('Nhan cu chi (khong dau): ').strip()
    # Validate before opening the device, without creating directories.
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,64}', label) or label.upper() in {'CON', 'PRN', 'AUX', 'NUL', *(f'COM{i}' for i in range(1, 10)), *(f'LPT{i}' for i in range(1, 10))}:
        parser.error('Nhan khong hop le')
    try:
        import serial
    except ImportError:
        parser.error('Can cai pyserial: python -m pip install pyserial')
    try:
        with serial.Serial(args.port, args.baud, timeout=0.2) as port:
            print('Da ket noi. Doi bo mach khoi dong; hay hieu chuan truoc khi thu.')
            time.sleep(2)
            while True:
                if input('Thuc hien cu chi, doi ket thuc, roi Enter de luu (q de thoat): ').strip().lower() == 'q':
                    break
                port.reset_input_buffer()
                port.write(b'd')
                lines = []
                deadline = time.monotonic() + 5
                while time.monotonic() < deadline:
                    line = port.readline().decode('utf-8', errors='replace').strip()
                    if START.fullmatch(line):
                        lines = [line]
                    elif lines and line:
                        lines.append(line)
                        if line == END:
                            break
                    elif '[CSV] Chua co' in line:
                        break
                try:
                    rows = parse_dump(lines)
                    print('Da luu:', save_sample(Path('dataset'), label, rows))
                    print('Hay kiem tra cua so vua luu: lenh d co the tra lai cu chi cu neu onset khong duoc phat hien.')
                except (ValueError, OSError) as exc:
                    print('Khong luu:', exc)
    except (serial.SerialException, OSError) as exc:
        print('Loi Serial:', exc)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
