/**
 * Content service — 20 resource doc.
 *
 * Moi endpoint tra van DUNG shape ma frontend dang doc tu
 * `/data/{resource}.json`, nen frontend chi can doi adapter chu khong doi
 * code goi. Vi du `GET /api/v1/counselors` tra `{ counselors: [...] }`.
 */
import type { DataSource, Repository } from 'typeorm';

export interface ResourceEnvelope<TKey extends string, TItem> {
  [key in TKey]: TItem[];
}

export class ContentService {
  constructor(private readonly dataSource: DataSource) {}

  /** Doc 1 resource theo ten bang, tra ve `{ [key]: rows }`. */
  async list<TKey extends string, TItem>(
    table: string,
    key: TKey,
    options: { relations?: Record<string, boolean>; where?: Record<string, unknown> } = {},
  ): Promise<ResourceEnvelope<TKey, TItem>> {
    const repo = this.repo(table);
    const rows = options.relations
      ? await repo.find({ ...options })
      : await repo.find({ ...options });
    return { [key]: rows } as ResourceEnvelope<TKey, TItem>;
  }

  private repo(table: string): Repository<Record<string, unknown>> {
    return this.dataSource.getRepository(
      table,
    ) as unknown as Repository<Record<string, unknown>>;
  }
}
