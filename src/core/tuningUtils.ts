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

const tuningWeight = (a: number[]) => a.reduce((acc, current) => acc + current, 0);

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

export class GuitarTuning {
  tuning: number[] = [0, 0, 0, 0, 0, 0];

  constructor(tuning: number[] = [0, 0, 0, 0, 0, 0]) {
    this.tuning = tuning;
  }

  private getNoteName(n: number): string {
    return NOTE_NAMES[((n % 12) + 12) % 12];
  }

  get strings(): number {
    return this.tuning.length;
  }

  get name(): string {
    if (!this.tuning || this.tuning.length < 4)
      return '';

    const open = this.tuning.length === 4 ? OPEN_BASS : OPEN_GTR;
    const t = open.map((_, i) => +((this.tuning || [])[i] || 0));
    const final = open.map((on, i) => on + t[i]);

    let name = NAMED_TUNINGS[t.join(',')] || 'Custom tuning';
    if (t.every((v) => v === t[0]))
      name = this.getNoteName(final[0]) + ' Standard';
    else
      if (t[0] === t[1] - 2 && t.slice(1).every((v) => v === t[1]))
        name = 'Drop ' + this.getNoteName(final[0]);

    return name;
  }

  get midiNotes(): number[] {
    if (!this.tuning)
      return [];

    const open = this.tuning.length === 4 ? OPEN_BASS : OPEN_GTR;
    const t = open.map((_, i) => +((this.tuning || [])[i] || 0));
    return open.map((on, i) => on + t[i]);
  }

  get notes() {
    return this.midiNotes.map((n) => this.getNoteName(n));
  }

  getPitchShift(target: GuitarTuning, lowestStringIndex: number = 0): number {
    if (this.strings !== target.strings)
      return 0;

    // Собираем разницу по всем струнам, кроме басовой (drop-струны)
    const nonDropShifts: number[] = [];

    for (let i = 0; i < target.strings; i++) {
      // Исключение верхней и второй струны из поиска сдвига
      if (i === lowestStringIndex || i == this.strings - 2)
        continue;
      nonDropShifts.push(target.tuning[i] - this.tuning[i]);
    }

    if (nonDropShifts.length === 0)
      return 0;

    const baseShift = nonDropShifts[0];

    // Проверяем, что все остальные струны сдвинуты одинаково
    const isUniform = nonDropShifts.every((shift) => shift === baseShift);

    return isUniform ? baseShift : 0;
  }
}

export class TuningUtils {
  static tunings(type: InstrumentType): GuitarTuning[] {
    return type == 'bass'
      ? this.bass()
      : this.guitar();
  }

  static tuning(type: InstrumentType, num: number) {
    return this.tunings(type)[num];
  }

  static guitar(): GuitarTuning[] {
    const guitarStandardShifts = [0, -1, -2, -3, -4, -5];
    return [
      ...generateTunings({ stringsCount: 6, shifts: guitarStandardShifts, isDrop: false, }),
      ...generateTunings({ stringsCount: 6, shifts: guitarStandardShifts, isDrop: true, }),
    ]
      .sort((a, b) => tuningWeight(b) - tuningWeight(a))
      .concat(Object.keys(NAMED_TUNINGS).map((t) => t.split(',').map((n) => parseInt(n))))
      .map((t) => new GuitarTuning(t));
  }

  static bass(): GuitarTuning[] {
    const bassShifts = [0, -1, -2, -3, -4, -5];
    return [
      ...generateTunings({ stringsCount: 4, shifts: bassShifts, isDrop: false }),
      ...generateTunings({ stringsCount: 4, shifts: bassShifts, isDrop: true }),
    ]
      .sort((a, b) => tuningWeight(b) - tuningWeight(a))
      .map((t) => new GuitarTuning(t));
  }

  /**
   * Посеместровый остаток (в полутонах) после выравнивания targetTuning
   * относительно sourceTuning через pitch shifting.
   * result[i] = targetTuning.tuning[i] - (sourceTuning.tuning[i] + pitchShift).
   * Для равномерного перестроя все значения равны 0; для drop-струн, например, -2.
   * Пустой массив — если количество струн не совпадает.
   */
  static getStringShifts(
    sourceTuning: GuitarTuning,
    targetTuning: GuitarTuning,
    lowestStringIndex: number = 0
  ): number[] {
    if (sourceTuning.strings !== targetTuning.strings)
      return [];

    const shift = this.getPitchShift(sourceTuning, targetTuning, lowestStringIndex);
    return targetTuning.tuning.map((v, i) => v - sourceTuning.tuning[i] - shift);
  }

  static getPitchShift(
    sourceTuning: GuitarTuning,
    targetTuning: GuitarTuning,
    lowestStringIndex: number = 0
  ): number {
    if (sourceTuning.strings !== targetTuning.strings)
      return 0;

    // Собираем разницу по всем струнам, кроме басовой (drop-струны)
    const nonDropShifts: number[] = [];

    for (let i = 0; i < sourceTuning.strings; i++) {
      // Исключение верхней и второй струны из поиска сдвига
      if (i === lowestStringIndex || i == sourceTuning.strings - 2)
        continue;
      nonDropShifts.push(targetTuning.tuning[i] - sourceTuning.tuning[i]);
    }

    if (nonDropShifts.length === 0)
      return 0;

    const baseShift = nonDropShifts[0];

    // Проверяем, что все остальные струны сдвинуты одинаково
    const isUniform = nonDropShifts.every((shift) => shift === baseShift);

    return isUniform ? baseShift : 0;
  }
}