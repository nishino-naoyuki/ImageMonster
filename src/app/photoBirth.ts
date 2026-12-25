import { addPhotoBirth, type PhotoBirthCandidate } from '../core/game/photoBirth.ts';
import type { PhotoMonsterMasters } from '../core/photo/photoMonsterGenerator.ts';
import type { WorldSnapshot } from '../core/types/world.ts';
import type { ImamonDatabase } from '../infra/db/imamonDb.ts';
import { saveWorldSnapshot } from '../infra/db/worldRepository.ts';

/**
 * S04 写真誕生のアプリ層。決まりは core/game/photoBirth.ts にあり、ここは登録して保存するだけ。
 */
export async function registerPhotoBirth(params: {
  db: ImamonDatabase;
  snapshot: WorldSnapshot;
  candidate: PhotoBirthCandidate;
  name: string;
  masters: PhotoMonsterMasters;
}): Promise<WorldSnapshot> {
  return saveWorldSnapshot(params.db, addPhotoBirth(params), false);
}

export * from '../core/game/photoBirth.ts';
export { suggestMonsterName } from '../core/game/names.ts';
