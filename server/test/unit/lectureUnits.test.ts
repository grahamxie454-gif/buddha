import { describe, expect, it } from 'vitest';
import { buildUnits, unitResolver } from '../../public/js/lectureUnits.js';

// 區塊 [起, 終, 有文字, 引文(0 無／1 引文加其他文字／2 純引文)]
const B = (s: number, e: number | null, text: 0 | 1, q: 0 | 1 | 2 = 0) => [s, e, text, q];

describe('buildUnits（日常老和尚講記的單位）', () => {
  it('一次讀誦（連續純引文）到下一次讀誦之前是一個單位，並接上後面的講解', () => {
    const { units, byBlock } = buildUnits([
      {
        ord: 0,
        title: '014A',
        blocks: [
          B(0, 5, 0),
          B(5, 10, 1, 2), // 引文
          B(10, 20, 1, 2), // 連續引文 → 同一個單位
          B(20, 90, 1), // 講解
          B(90, 100, 1, 2), // 下一次讀誦
          B(100, 200, 1), // 講解
        ],
      },
    ]);
    expect(units).toHaveLength(2);
    expect(units[0]!.parts).toEqual([{ ord: 0, from: 1, to: 4, t0: 5, t1: 90 }]);
    expect(units[1]!.parts).toEqual([{ ord: 0, from: 4, to: 6, t0: 90, t1: 200 }]);
    expect(byBlock.get('0.2')).toBe(0);
    expect(byBlock.get('0.3')).toBe(0);
    expect(byBlock.get('0.4')).toBe(1);
  });

  it('引文後同一區塊還有講解：下一次引文是新的單位', () => {
    const { units } = buildUnits([
      { ord: 0, title: '001A', blocks: [B(0, 5, 1, 1), B(5, 9, 1, 2)] },
    ]);
    expect(units).toHaveLength(2);
  });

  it('單位跨到下一面：A 面最後一個單位的講解接上 B 面第一次讀誦之前的內容', () => {
    const { units, byBlock } = buildUnits([
      { ord: 0, title: '015A', blocks: [B(0, 3, 0), B(3, 8, 1, 2), B(8, 1700, 1)] },
      { ord: 1, title: '015B', blocks: [B(0, 6, 0), B(6, 40, 1), B(40, 50, 1, 2), B(50, 900, 1)] },
    ]);
    expect(units).toHaveLength(2);
    expect(units[0]!.parts).toEqual([
      { ord: 0, from: 1, to: 3, t0: 3, t1: 1700 },
      { ord: 1, from: 1, to: 2, t0: 6, t1: 40 },
    ]);
    expect(units[1]!.parts).toEqual([{ ord: 1, from: 2, to: 4, t0: 40, t1: 900 }]);
    expect(byBlock.get('1.1')).toBe(0);
    expect(byBlock.get('1.2')).toBe(1);
  });

  it('A 面結尾是純引文、B 面開頭也是引文：算同一次讀誦', () => {
    const { units } = buildUnits([
      { ord: 0, title: '020A', blocks: [B(0, 5, 1, 2), B(5, 1700, 1, 2)] },
      { ord: 1, title: '020B', blocks: [B(0, 10, 1, 2), B(10, 60, 1)] },
    ]);
    expect(units).toHaveLength(1);
    expect(units[0]!.parts.map((p) => p.ord)).toEqual([0, 1]);
  });

  it('中間缺了一面（講次不連續）：不跨過去接', () => {
    const { units } = buildUnits([
      { ord: 0, title: '066A', blocks: [B(0, 5, 1, 2), B(5, 1700, 1)] },
      { ord: 1, title: '067A', blocks: [B(0, 20, 1), B(20, 30, 1, 2), B(30, 900, 1)] },
    ]);
    expect(units).toHaveLength(3); // 066A 的單位、067A 開頭（無讀誦）、067A 的單位
    expect(units[0]!.parts).toHaveLength(1);
  });

  it('沒有時間區塊的講次略過', () => {
    expect(buildUnits([{ ord: 0, title: '001A', blocks: [] }]).units).toHaveLength(0);
  });
});

describe('buildUnits perTrack（廣海明月、止觀初探：每講各自成單位）', () => {
  const tracks = [
    { ord: 0, title: '0259 甲', blocks: [B(0, 5, 1), B(5, 30, 1, 1), B(30, 60, 1)] },
    { ord: 1, title: '0260 乙', blocks: [B(0, 8, 1), B(8, 40, 1, 1)] },
  ];

  it('預設會把下一講開頭的講解接到前一個單位後面；perTrack 不會跨講', () => {
    const merged = buildUnits(tracks);
    expect(merged.units.some((u) => u.parts.length > 1)).toBe(true);
    const { units, byBlock } = buildUnits(tracks, { perTrack: true });
    expect(units.every((u) => u.parts.length === 1)).toBe(true);
    // 每一講：引文之前的開場自成一個單位，從引文區塊起到講末是下一個單位
    expect(units.map((u) => [u.parts[0]!.ord, u.parts[0]!.from, u.parts[0]!.to])).toEqual([
      [0, 0, 1],
      [0, 1, 3],
      [1, 0, 1],
      [1, 1, 2],
    ]);
    expect(byBlock.get('0.2')).toBe(1);
    expect(byBlock.get('1.0')).toBe(2);
  });
});

describe('跨講人工範圍', () => {
  it('每講獨立切分時，人工範圍仍包含五講，標亮與播放採用相同的區塊及時間', () => {
    const tracks = Array.from({ length: 5 }, (_, ord) => ({
      ord,
      title: `第${ord + 1}講`,
      blocks: [B(0, 5, 0), B(5, 30, 1), B(30, 60, 1)],
    }));
    const { units, byBlock } = buildUnits(tracks, { perTrack: true });
    const resolve = unitResolver(tracks, units, byBlock);
    expect(resolve('0.2~4.1')?.unit.parts).toEqual([
      { ord: 0, from: 2, to: 3, t0: 30, t1: 60 },
      { ord: 1, from: 1, to: 3, t0: 5, t1: 60 },
      { ord: 2, from: 1, to: 3, t0: 5, t1: 60 },
      { ord: 3, from: 1, to: 3, t0: 5, t1: 60 },
      { ord: 4, from: 1, to: 2, t0: 5, t1: 30 },
    ]);
  });
});
