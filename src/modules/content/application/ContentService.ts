/**
 * Content service — 20 resource doc.
 *
 * Moi endpoint tra van DUNG shape ma frontend dang doc tu
 * `/data/{resource}.json`, nen frontend chi can doi adapter chu khong doi
 * code goi. Vi du `GET /api/v1/counselors` tra `{ counselors: [...] }`.
 */
import type { DataSource, FindManyOptions, Repository } from 'typeorm';

export type ResourceEnvelope<TKey extends string, TItem> = Record<TKey, TItem[]>;

/**
 * Bang noi dung co column `position` va can sap xep theo asc khi tra ve
 * public (landing). Hien chi co 2 bang: `faq` va `how_it_works`. Khi them
 * bang moi co `position`, chi can them vao day — khong sua route.
 */
const POSITION_TABLES: ReadonlySet<string> = new Set(['faq', 'how_it_works']);

export class ContentService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Doc 1 resource theo ten bang, tra ve `{ [key]: rows }`.
   *
   * Tu dong them `ORDER BY position ASC` cho cac bang trong POSITION_TABLES
   * neu caller khong truyen `order` rieng. Ly do: truoc day FE tu sort sau
   * khi goi service, nhung de dam bao moi consumer deu nhan dung thu tu
   * (gom ca cache, trang landing doc truc tiep API, etc.) nen sort tai day.
   */
  async list<TKey extends string, TItem>(
    table: string,
    key: TKey,
    options: FindManyOptions = {},
  ): Promise<ResourceEnvelope<TKey, TItem>> {
    const repo = this.repo(table);
    const shouldSortByPosition = POSITION_TABLES.has(table) && !options.order;
    const opts = shouldSortByPosition
      ? { ...options, order: { position: 'ASC' as const } }
      : options;
    const rows = await repo.find(opts);
    return { [key]: rows } as ResourceEnvelope<TKey, TItem>;
  }

  private repo(table: string): Repository<Record<string, unknown>> {
    return this.dataSource.getRepository(
      table,
    );
  }
}
