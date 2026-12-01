import { NAMED_TUNINGS, NOTE_NAMES, OPEN_BASS, OPEN_GTR, type InstrumentType } from "./const";

interface GenerateTuningsOptions {
  /** Количество струн (например, 6 для гитары, 4 для баса) */
  stringsCount: number;
  /** Массив общих сдвигов от стандартного строя в полутонах (например, [0, -1, -2, -3, -4, -5]) */
  shifts: number[];
  /** Флаг drop-тюнинга (опускает самую толстую струну еще на 2 полутона) */
  isDrop?: boolean;
  /** Индекс самой толстой струны (по умолчанию 0; передайте stringsCount - 1, если массив идет от тонкой к толстой) */
  lowestStringIndex?: number;
}

function generateTunings({
  stringsCount,
  shifts,
  isDrop = false,
  lowestStringIndex = 0,
}: GenerateTuningsOptions): number[][] {
  return shifts.map((shift) => {
    const tuning = new Array<number>(stringsCount).fill(shift);

    if (isDrop && stringsCount > 0) {
      tuning[lowestStringIndex] -= 2;
    }

    return tuning;
  });
}

export class TuningUtils {
  static tunings(type: InstrumentType) {
    return type == 'bass'
      ? this.bass()
      : this.guitar();
  }

  static tuning(type: InstrumentType, num: number) {
    return this.tunings(type)[num];
  }

  static guitar(): number[][] {
    const guitarStandardShifts = [0, -1, -2, -3, -4, -5];
    return [
      ...generateTunings({ stringsCount: 6, shifts: guitarStandardShifts, isDrop: false, }),
      ...generateTunings({ stringsCount: 6, shifts: guitarStandardShifts, isDrop: true, }),
      ...Object.keys(NAMED_TUNINGS).map((t) => t.split(',').map((n) => parseInt(n)))
    ]
  }

  static bass(): number[][] {
    const bassShifts = [0, -1, -2, -3, -4, -5];
    return [
      ...generateTunings({ stringsCount: 4, shifts: bassShifts, isDrop: false }),
      ...generateTunings({ stringsCount: 4, shifts: bassShifts, isDrop: true }),
    ];
  }

  static getNoteName(n: number) {
    return NOTE_NAMES[((n % 12) + 12) % 12];
  }

  static getTuningName(tuning: number[]) {
    if (!tuning)
      return { name: '', notes: [] };

    const open = tuning.length === 4 ? OPEN_BASS : OPEN_GTR;
    const t = open.map((_, i) => +((tuning || [])[i] || 0));
    const final = open.map((on, i) => on + t[i]);

    let name = NAMED_TUNINGS[t.join(',')] || 'Custom tuning';
    if (t.every((v) => v === t[0]))
      name = this.getNoteName(final[0]) + ' Standard';
    else
      if (t[0] === t[1] - 2 && t.slice(1).every((v) => v === t[1]))
        name = 'Drop ' + this.getNoteName(final[0]);

    return { name: name, notes: final.map((n) => this.getNoteName(n)) };
  }

  static getPitchShift(
    sourceTuning: readonly number[],
    targetTuning: readonly number[],
    lowestStringIndex: number = 0
  ): number {
    if (sourceTuning.length !== targetTuning.length)
      return 0;

    // Собираем разницу по всем струнам, кроме басовой (drop-струны)
    const nonDropShifts: number[] = [];

    for (let i = 0; i < sourceTuning.length; i++) {
      // Исключение верхней и второй струны из поиска сдвига
      if (i === lowestStringIndex || i == sourceTuning.length - 2)
        continue;
      nonDropShifts.push(targetTuning[i] - sourceTuning[i]);
    }

    if (nonDropShifts.length === 0)
      return 0;

    const baseShift = nonDropShifts[0];

    // Проверяем, что все остальные струны сдвинуты одинаково
    const isUniform = nonDropShifts.every((shift) => shift === baseShift);

    return isUniform ? baseShift : 0;
  }
}