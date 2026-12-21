import { describe, expect, it } from 'vitest';
import { MAX_ESCORTS } from './formation';
import { defaultConfig, parseConfig } from './mission-config';

describe('the mission config', () => {
  it('has a choice for every place a formation can have', () => {
    expect(defaultConfig().escorts).toHaveLength(MAX_ESCORTS);
    expect(parseConfig(null).escorts).toHaveLength(MAX_ESCORTS);
  });

  it('reads a save from when there were two escorts, and gives the others their defaults', () => {
    const saved = parseConfig({
      formation: 'vic',
      escorts: [
        { model: 'f16', paint: 'navy', stack: 1 },
        { model: 'f35', paint: 'desert', stack: -1 },
      ],
    });
    expect(saved.escorts).toHaveLength(MAX_ESCORTS);
    expect(saved.escorts[0]).toEqual({ model: 'f16', paint: 'navy', stack: 1 });
    expect(saved.escorts[1]).toEqual({ model: 'f35', paint: 'desert', stack: -1 });
    expect(saved.escorts[2]).toEqual({ model: '', paint: 'stock', stack: 0 });
    expect(saved.escorts[3]).toEqual({ model: '', paint: 'stock', stack: 0 });
  });

  it('keeps all four escorts of a save that has them', () => {
    const saved = parseConfig({ formation: 'cross', escorts: [{ paint: 'navy' }, { paint: 'desert' }, { paint: 'forest' }, { paint: 'crimson' }] });
    expect(saved.escorts.map(e => e.paint)).toEqual(['navy', 'desert', 'forest', 'crimson']);
  });

  it('accepts the new formations and falls back for one it does not know', () => {
    for (const id of ['cross', 'box', 'diamond', 'wedge', 'trail', 'line-abreast']) expect(parseConfig({ formation: id }).formation).toBe(id);
    expect(parseConfig({ formation: 'swarm' }).formation).toBe('vic');
  });

  it('does not share one escort between two places', () => {
    const c = defaultConfig();
    c.escorts[0].paint = 'navy';
    expect(c.escorts[1].paint).toBe('stock');
  });
});
