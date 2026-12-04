/**
 * CBT reference catalog — nguồn chuẩn cho soạn chương trình điều trị.
 *
 * ## Mục đích
 *
 * Bác sĩ soạn curriculum cần bám theo tài liệu gốc (VA MIRECC 2021). Trước
 * đây nội dung bị sao chép thủ công vào seed, dẫn tới sai lệch — ví dụ
 * template "Lo âu" ghi **6 buổi** trong khi Appendix B (Provider pp.163-164)
 * thực sự có **8 buổi**.
 *
 * Catalog này là **nguồn duy nhất** (single source of truth) cho:
 *  - tên module + mục tiêu + agenda,
 *  - 2 outline mẫu Appendix B (8 buổi mỗi cái),
 *  - worksheet/handout kèm trang.
 *
 * ## Quy tắc trích dẫn (bắt buộc)
 *
 * 1. `printedPage` = **trang in** trên giấy. `pdfPage` = trang trong file PDF.
 *    Hai trang này KHÔNG giống nhau ở cả 2 cuốn sách → phải giữ cả hai.
 * 2. KHÔNG gán thời lượng buổi, ngưỡng triệu chứng hay khuyến nghị lâm sàng
 *    mà sách không nói. `sessionDurationMin` luôn là `null` trong catalog.
 * 3. Mọi ID là ổn định theo dạng slug để FE/BE/DB tham chiếu được — không
 *    suy luận bằng cách so khớp tiêu đề (title matching rất dễ vỡ).
 *
 * ## Nguồn
 *
 * - "A Provider's Guide to Brief Cognitive Behavioral Therapy" (VA MIRECC,
 *   2021) — 18 module, Appendix A (patient handouts), Appendix B (2 outline).
 * - "A Therapist's Guide to Brief Cognitive Behavioral Therapy" — 14 module
 *   (bản dành cho tham vấn viên), Appendix A/B cùng nội dung handout.
 */

/** Version của contract catalog — tăng khi shape hoặc nội dung đổi. */
export const CBT_REFERENCE_VERSION = '1.0.0';

export type CbtSourceId = 'provider-guide' | 'therapist-guide';

export interface CbtSource {
  /** ID ổn định — tham chiếu từ module/worksheet/program. */
  id: CbtSourceId;
  /** Tên đầy đủ của sách. */
  title: string;
  /** Năm/xuất bản. */
  version: string;
  /** Tổng số trang IN của sách. */
  printedPageCount: number;
  /** Tổng số trang của file PDF. */
  pdfPageCount: number;
  /** Tên file nguồn trong `research/`. */
  fileName: string;
}

export interface CbtModule {
  /** ID ổn định: `<source>-m<number 2 chữ số>`. */
  id: string;
  sourceId: CbtSourceId;
  /** Số module trong sách (1-based). */
  number: number;
  title: string;
  /** Trang IN bắt đầu module. */
  printedPage: number;
  /** Trang PDF bắt đầu module. */
  pdfPage: number;
  /** Mục tiêu học của module (rút gọn từ sách, không bịa). */
  objectives: readonly string[];
  /** Các bước chính trong module. */
  agenda: readonly string[];
  /** Worksheet/handout liên quan — trỏ tới `CbtWorksheet.id`. */
  worksheetIds: string[];
}

export interface CbtWorksheet {
  /** ID ổn định: `ws-<slug>`. */
  id: string;
  sourceId: CbtSourceId;
  title: string;
  /** Trang IN. */
  printedPage: number;
  /** Trang PDF. */
  pdfPage: number;
}

export interface CbtProgramSession {
  /** Số buổi (1-based, liên tục). */
  number: number;
  title: string;
  /** Mục tiêu buổi — lấy từ nội dung buổi trong Appendix B. */
  objectives: readonly string[];
  /** Chương trình buổi — lấy từ nội dung buổi trong Appendix B. */
  agenda: readonly string[];
  /** Module sách mà buổi này dựa vào — trỏ tới `CbtModule.id`. */
  moduleId: string | null;
  /** ID ổn định của buổi trong chương trình: `<programId>-s<n>`. */
  referenceId: string;
}

export interface CbtProgram {
  /** ID ổn định — trùng với `id` của template seed để liên kết 2 chiều. */
  id: string;
  title: string;
  sourceId: CbtSourceId;
  /** Trích dẫn đầy đủ tới vị trí trong sách. */
  sourceRef: string;
  /** Số buổi (luôn 8 cho 2 outline Appendix B). */
  sessionCount: number;
  /**
   * Thời lượng buổi — LUÔN `null`.
   *
   * Sách không quy định thời lượng buổi; bác sĩ tự quyết định theo lịch.
   */
  sessionDurationMin: null;
  /** Module sách mà chương trình dựa vào. */
  modules: readonly string[];
  sessions: readonly CbtProgramSession[];
}

export interface CbtReferenceCatalog {
  version: string;
  sources: readonly CbtSource[];
  modules: readonly CbtModule[];
  programs: readonly CbtProgram[];
  worksheets: readonly CbtWorksheet[];
}

/* ──────────────────────────────────────────────────────────────────────────
 * Nguồn
 * ────────────────────────────────────────────────────────────────────────── */

const SOURCES: readonly CbtSource[] = Object.freeze([
  Object.freeze({
    id: 'provider-guide',
    title: "A Provider's Guide to Brief Cognitive Behavioral Therapy",
    version: 'VA MIRECC 2021',
    printedPageCount: 164,
    pdfPageCount: 164,
    fileName: 'A_PROVIDER’S_GUIDE_TO_BRIEF_COGNITIVE_BEHAVIORAL_THERAPY.pdf',
  }),
  Object.freeze({
    id: 'therapist-guide',
    title: 'A Therapist’s Guide to Brief Cognitive Behavioral Therapy',
    version: 'VA MIRECC 2021',
    printedPageCount: 117,
    pdfPageCount: 111,
    fileName: 'A_THERAPIST_GUIDE_TO_BRIEF_COGNITIVE_BEHAVIORAL_THERAPY.pdf',
  }),
]);

/* ──────────────────────────────────────────────────────────────────────────
 * Worksheet (patient handouts)
 *
 * Trang lấy từ Appendix A của từng cuốn:
 *  - Provider: Appendix A bắt đầu ở trang in 142 (PDF 142).
 *  - Therapist: Appendix A bắt đầu ở trang in 92 (PDF 88).
 * ────────────────────────────────────────────────────────────────────────── */

const WORKSHEETS: readonly CbtWorksheet[] = Object.freeze([
  // ── Provider Guide, Appendix A (trang in 142-159) ──────────────────────
  Object.freeze({
    id: 'ws-cbt-model',
    sourceId: 'provider-guide',
    title: 'Cognitive Behavioral Model',
    printedPage: 142,
    pdfPage: 142,
  }),
  Object.freeze({
    id: 'ws-bridging-sessions',
    sourceId: 'provider-guide',
    title: 'Bridging Sessions',
    printedPage: 143,
    pdfPage: 143,
  }),
  Object.freeze({
    id: 'ws-unhelpful-thinking-styles',
    sourceId: 'provider-guide',
    title: 'Unhelpful Thinking Styles',
    printedPage: 144,
    pdfPage: 144,
  }),
  Object.freeze({
    id: 'ws-thought-record-7col',
    sourceId: 'provider-guide',
    title: 'Thought Record',
    printedPage: 145,
    pdfPage: 145,
  }),
  Object.freeze({
    id: 'ws-helpful-questions',
    sourceId: 'provider-guide',
    title: 'Helpful Questions',
    printedPage: 146,
    pdfPage: 146,
  }),
  Object.freeze({
    id: 'ws-thought-record-3col',
    sourceId: 'provider-guide',
    title: 'Thought Record (3 cột)',
    printedPage: 147,
    pdfPage: 147,
  }),
  Object.freeze({
    id: 'ws-functional-assessment-abc',
    sourceId: 'provider-guide',
    title: 'Functional Assessment ABC’s',
    printedPage: 148,
    pdfPage: 148,
  }),
  Object.freeze({
    id: 'ws-mood-and-behavior',
    sourceId: 'provider-guide',
    title: 'Mood and Behavior',
    printedPage: 149,
    pdfPage: 149,
  }),
  Object.freeze({
    id: 'ws-activities-checklist',
    sourceId: 'provider-guide',
    title: 'Activities Checklist',
    printedPage: 150,
    pdfPage: 150,
  }),
  Object.freeze({
    id: 'ws-mood-monitoring-activity-chart',
    sourceId: 'provider-guide',
    title: 'Mood Monitoring and Activity Chart',
    printedPage: 151,
    pdfPage: 151,
  }),
  Object.freeze({
    id: 'ws-solved-problem-solving',
    sourceId: 'provider-guide',
    title: 'SOLVED: Problem-Solving Exercise',
    printedPage: 152,
    pdfPage: 152,
  }),
  Object.freeze({
    id: 'ws-pros-and-cons',
    sourceId: 'provider-guide',
    title: 'Pros and Cons',
    printedPage: 153,
    pdfPage: 153,
  }),
  Object.freeze({
    id: 'ws-tensing-instructions',
    sourceId: 'provider-guide',
    title: 'Tensing Instructions',
    printedPage: 154,
    pdfPage: 154,
  }),
  Object.freeze({
    id: 'ws-deep-breathing',
    sourceId: 'provider-guide',
    title: 'Deep-Breathing Technique',
    printedPage: 155,
    pdfPage: 155,
  }),
  Object.freeze({
    id: 'ws-imagery-scripts',
    sourceId: 'provider-guide',
    title: 'Imagery: In-Session Example Scripts',
    printedPage: 156,
    pdfPage: 156,
  }),
  Object.freeze({
    id: 'ws-imagery-meadows',
    sourceId: 'provider-guide',
    title: 'Imagery: The Meadows',
    printedPage: 157,
    pdfPage: 157,
  }),
  Object.freeze({
    id: 'ws-rating-moods',
    sourceId: 'provider-guide',
    title: 'Rating Moods',
    printedPage: 158,
    pdfPage: 158,
  }),
  Object.freeze({
    id: 'ws-self-management-time-guide',
    sourceId: 'provider-guide',
    title: 'Self-Management Time Guide',
    printedPage: 159,
    pdfPage: 159,
  }),

  // ── Therapist Guide, Appendix A (trang in 92-110) ──────────────────────
  Object.freeze({
    id: 'tw-cbt-model',
    sourceId: 'therapist-guide',
    title: 'Cognitive Behavioral Model',
    printedPage: 92,
    pdfPage: 88,
  }),
  Object.freeze({
    id: 'tw-bridging-sessions',
    sourceId: 'therapist-guide',
    title: 'Bridging Sessions',
    printedPage: 93,
    pdfPage: 89,
  }),
  Object.freeze({
    id: 'tw-cognitive-distortions',
    sourceId: 'therapist-guide',
    title: 'Cognitive Distortions',
    printedPage: 94,
    pdfPage: 90,
  }),
  Object.freeze({
    id: 'tw-thought-record-7col',
    sourceId: 'therapist-guide',
    title: 'Thought Record',
    printedPage: 95,
    pdfPage: 91,
  }),
  Object.freeze({
    id: 'tw-helpful-questions',
    sourceId: 'therapist-guide',
    title: 'Helpful Questions',
    printedPage: 96,
    pdfPage: 92,
  }),
  Object.freeze({
    id: 'tw-thought-record-3col',
    sourceId: 'therapist-guide',
    title: 'Thought Record (3 cột)',
    printedPage: 97,
    pdfPage: 93,
  }),
  Object.freeze({
    id: 'tw-functional-assessment-abc',
    sourceId: 'therapist-guide',
    title: 'Functional Assessment: ABC’s',
    printedPage: 98,
    pdfPage: 94,
  }),
  Object.freeze({
    id: 'tw-mood-and-behavior',
    sourceId: 'therapist-guide',
    title: 'Mood and Behavior',
    printedPage: 99,
    pdfPage: 95,
  }),
  Object.freeze({
    id: 'tw-activities-checklist',
    sourceId: 'therapist-guide',
    title: 'Activities Checklist',
    printedPage: 100,
    pdfPage: 96,
  }),
  Object.freeze({
    id: 'tw-mood-monitoring-activity-chart',
    sourceId: 'therapist-guide',
    title: 'Mood Monitoring and Activity Chart',
    printedPage: 101,
    pdfPage: 97,
  }),
  Object.freeze({
    id: 'tw-solved-problem-solving',
    sourceId: 'therapist-guide',
    title: 'SOLVED: Problem-Solving Exercise',
    printedPage: 102,
    pdfPage: 98,
  }),
  Object.freeze({
    id: 'tw-pros-and-cons',
    sourceId: 'therapist-guide',
    title: 'Pros and Cons',
    printedPage: 103,
    pdfPage: 99,
  }),
  Object.freeze({
    id: 'tw-tensing-instructions',
    sourceId: 'therapist-guide',
    title: 'Tensing Instructions',
    printedPage: 105,
    pdfPage: 101,
  }),
  Object.freeze({
    id: 'tw-deep-breathing',
    sourceId: 'therapist-guide',
    title: 'Deep-Breathing Technique',
    printedPage: 106,
    pdfPage: 102,
  }),
  Object.freeze({
    id: 'tw-imagery-scripts',
    sourceId: 'therapist-guide',
    title: 'Imagery: Example Scripts',
    printedPage: 107,
    pdfPage: 103,
  }),
  Object.freeze({
    id: 'tw-imagery-meadows',
    sourceId: 'therapist-guide',
    title: 'Imagery: The Meadows',
    printedPage: 108,
    pdfPage: 104,
  }),
  Object.freeze({
    id: 'tw-rating-moods',
    sourceId: 'therapist-guide',
    title: 'Rating Moods',
    printedPage: 109,
    pdfPage: 105,
  }),
  Object.freeze({
    id: 'tw-self-management-time-guide',
    sourceId: 'therapist-guide',
    title: 'Self-Management Time Guide',
    printedPage: 110,
    pdfPage: 106,
  }),
]);

/* ──────────────────────────────────────────────────────────────────────────
 * Module — Provider Guide (18 module)
 *
 * `printedPage` = trang có tiêu đề "Module N: ..." trong sách.
 *
 * LƯU Ý: bảng mục lục ở trang 4 trỏ tới trang mở đầu phần "ESSENTIAL
 * PSYCHOTHERAPY SKILLS" (ví dụ M1 → trang 13), KHÔNG phải trang có tiêu đề
 * module. Trang có tiêu đề mới là trang module thực sự bắt đầu, nên M1 → p.6,
 * M2 → p.13, M3 → p.17, M4 → p.23, M5 → p.32, M6 → p.44, M7 → p.52,
 * M8 → p.57, M9 → p.62, M10 → p.67, M11 → p.71, M12 → p.84, M13 → p.91,
 * M14 → p.100, M15 → p.112, M16 → p.119, M17 → p.129, M18 → p.134.
 *
 * Trang PDF trùng trang in cho Provider Guide (bản PDF không có lề trước).
 * ────────────────────────────────────────────────────────────────────────── */

const PROVIDER_MODULES: readonly CbtModule[] = Object.freeze([
  Object.freeze({
    id: 'provider-m01',
    sourceId: 'provider-guide',
    number: 1,
    title: 'Introduction to Brief Cognitive Behavioral Therapy (bCBT)',
    printedPage: 6,
    pdfPage: 6,
    objectives: [
      'Hiểu CBT và quy trình cung cấp dịch vụ CBT ngắn hạn',
      'Nhận diện đối tượng phù hợp và không phù hợp với CBT ngắn hạn',
      'Mô tả cấu trúc một buổi CBT ngắn hạn điển hình',
    ],
    agenda: [
      'Giới thiệu CBT ngắn hạn và mô hình CBT',
      'Đánh giá mức độ phù hợp của bệnh nhân',
      'Giới thiệu cấu trúc buổi trị liệu',
    ],
    worksheetIds: ['ws-cbt-model'],
  }),
  Object.freeze({
    id: 'provider-m02',
    sourceId: 'provider-guide',
    number: 2,
    title: 'Using Supervision',
    printedPage: 13,
    pdfPage: 13,
    objectives: [
      'Thảo luận tầm quan trọng của giám số trong huấn luyện CBT',
      'Xác định các vai trò và chức năng trong giám số lâm sàng',
    ],
    agenda: [
      'Vai trò của giám số trong thực hành CBT',
      'Cấu trúc buổi giám số và chuẩn bị hồ sơ',
    ],
    worksheetIds: [],
  }),
  Object.freeze({
    id: 'provider-m03',
    sourceId: 'provider-guide',
    number: 3,
    title: 'Therapeutic Skills in Brief CBT',
    printedPage: 17,
    pdfPage: 17,
    objectives: [
      'Mô tả các kỹ năng trị liệu cốt lõi của CBT ngắn hạn',
      'Thực hành kỹ năng trò chuyện trị liệu cơ bản',
    ],
    agenda: [
      'Các yếu tố đặc thù trong trị liệu CBT ngắn hạn',
      'Kỹ năng phỏng vấn và xây dựng khung điều trị',
    ],
    worksheetIds: [],
  }),
  Object.freeze({
    id: 'provider-m04',
    sourceId: 'provider-guide',
    number: 4,
    title: 'Case Conceptualization and Treatment Planning',
    printedPage: 23,
    pdfPage: 23,
    objectives: [
      'Xây dựng khung nhận thức hành vi cho trường hợp lâm sàng',
      'Lập kế hoạch điều trị dựa trên nhận thức hành vi',
      'Áp dụng mô hình ABC trong phân tích chức năng',
    ],
    agenda: [
      'Thu thập thông tin và lập hồ sơ bệnh nhân',
      'Phân tích chức năng bằng mô hình ABC',
      'Xác định vấn đề mục tiêu và các kỹ năng cần dạy',
      'Lập kế hoạch điều trị',
    ],
    worksheetIds: ['ws-functional-assessment-abc'],
  }),
  Object.freeze({
    id: 'provider-m05',
    sourceId: 'provider-guide',
    number: 5,
    title: 'Cultural Considerations in Therapy',
    printedPage: 32,
    pdfPage: 32,
    objectives: [
      'Nhận diện yếu tố văn hóa ảnh hưởng tới quá trình trị liệu',
      'Điều chỉnh cách tiếp cận cho phù hợp với bối cảnh văn hóa',
    ],
    agenda: [
      'Văn hóa và quá trình trị liệu',
      'Thích ứng thực hành lâm sàng với bối cảnh văn hóa',
    ],
    worksheetIds: [],
  }),
  Object.freeze({
    id: 'provider-m06',
    sourceId: 'provider-guide',
    number: 6,
    title: 'Using Technology for Distance-Based Therapy',
    printedPage: 44,
    pdfPage: 44,
    objectives: [
      'Áp dụng nguyên tắc CBT ngắn hạn trong trị liệu từ xa',
      'Đánh giá các yếu tố công nghệ ảnh hưởng tới buổi trị liệu',
    ],
    agenda: [
      'Cân nhắc công nghệ trong bối cảnh trị liệu từ xa',
      'Điều chỉnh kế hoạch điều trị cho môi trường trực tuyến',
    ],
    worksheetIds: [],
  }),
  Object.freeze({
    id: 'provider-m07',
    sourceId: 'provider-guide',
    number: 7,
    title: 'Orienting the Patient to Brief Cognitive Behavioral Therapy',
    printedPage: 52,
    pdfPage: 52,
    objectives: [
      'Giải thích mô hình CBT cho bệnh nhân theo cách dễ hiểu',
      'Thiết lập kỳ vọng thực tế về quá trình điều trị',
    ],
    agenda: [
      'Định hướng bệnh nhân vào mô hình CBT',
      'Thiết lập kỳ vọng và mục tiêu ban đầu',
    ],
    worksheetIds: ['ws-cbt-model'],
  }),
  Object.freeze({
    id: 'provider-m08',
    sourceId: 'provider-guide',
    number: 8,
    title: 'Goal Setting',
    printedPage: 57,
    pdfPage: 57,
    objectives: [
      'Xác định mục tiêu điều trị cụ thể và đo lường được',
      'Hợp tác với bệnh nhân để thiết lập mục tiêu',
    ],
    agenda: [
      'Đặt mục tiêu cùng bệnh nhân',
      'Viết lại mục tiêu theo dạng đo lường được',
    ],
    worksheetIds: [],
  }),
  Object.freeze({
    id: 'provider-m09',
    sourceId: 'provider-guide',
    number: 9,
    title: 'Agenda Setting',
    printedPage: 62,
    pdfPage: 62,
    objectives: [
      'Xây dựng và ưu tiên agenda cho buổi trị liệu',
      'Quản lý thời gian các mục trong agenda',
    ],
    agenda: [
      'Kiểm tra tâm trạng bệnh nhân',
      'Nối buổi trước với buổi hiện tại (bridging)',
      'Đặt agenda và sắp xếp thứ tự ưu tiên',
      'Rà soát bài tập buổi trước',
    ],
    worksheetIds: ['ws-bridging-sessions'],
  }),
  Object.freeze({
    id: 'provider-m10',
    sourceId: 'provider-guide',
    number: 10,
    title: 'Homework',
    printedPage: 67,
    pdfPage: 67,
    objectives: [
      'Đặt bài tập giữa các buổi và giải thích lý do',
      'Rà soát và khắc phục khó khăn khi bệnh nhân không hoàn thành bài tập',
    ],
    agenda: [
      'Đặt bài tập cụ thể, có thể đo lường',
      'Rà soát bài tập buổi trước',
      'Giải quyết trở ngại khiến bệnh nhân không hoàn thành',
    ],
    worksheetIds: [],
  }),
  Object.freeze({
    id: 'provider-m11',
    sourceId: 'provider-guide',
    number: 11,
    title: 'Identifying Unhelpful Thinking',
    printedPage: 71,
    pdfPage: 71,
    objectives: [
      'Nhận diện các kiểu suy nghĩ không hỗ trợ',
      'Ghi nhận suy nghĩ tự động và "hot thought" trong tình huống cụ thể',
    ],
    agenda: [
      'Hướng dẫn bệnh nhân nhận diện suy nghĩ không hỗ trợ',
      'Thực hành với sự kiện trong tuần qua',
      'Thực hành sử dụng các câu hỏi hữu ích',
    ],
    worksheetIds: [
      'ws-thought-record-3col',
      'ws-unhelpful-thinking-styles',
      'ws-helpful-questions',
    ],
  }),
  Object.freeze({
    id: 'provider-m12',
    sourceId: 'provider-guide',
    number: 12,
    title: 'Challenging Unhelpful Thinking',
    printedPage: 84,
    pdfPage: 84,
    objectives: [
      'Thực hành các kỹ thuật phản biện suy nghĩ không hỗ trợ',
      'Hoàn thành bản ghi nhận suy nghĩ 7 cột',
    ],
    agenda: [
      'Chống lại suy nghĩ không hỗ trợ',
      'Hoàn thành bản ghi nhận suy nghĩ 7 cột trong buổi',
      'Đánh giá lại tâm trạng sau khi phản biện',
    ],
    worksheetIds: ['ws-thought-record-7col'],
  }),
  Object.freeze({
    id: 'provider-m13',
    sourceId: 'provider-guide',
    number: 13,
    title: 'Behavioral Activation',
    printedPage: 91,
    pdfPage: 91,
    objectives: [
      'Giải thích mối liên hệ giữa tâm trạng và hành vi',
      'Xác định các hoạt động có thể cải thiện tâm trạng',
      'Lập kế hoạch hoạt động và khắc phục trở ngại',
    ],
    agenda: [
      'Giới thiệu Behavioral Activation và khám phá hoạt động có thể giúp cải thiện tâm trạng',
      'Theo dõi tâm trạng và hoạt động',
      'Lập kế hoạch hoạt động và xử lý trở ngại',
    ],
    worksheetIds: [
      'ws-activities-checklist',
      'ws-mood-and-behavior',
      'ws-mood-monitoring-activity-chart',
    ],
  }),
  Object.freeze({
    id: 'provider-m14',
    sourceId: 'provider-guide',
    number: 14,
    title: 'Exposure Therapy in Brief CBT',
    printedPage: 100,
    pdfPage: 100,
    objectives: [
      'Xây dựng thang phơi bầy theo thứ tự giảm dần',
      'Hướng dẫn bệnh nhân đối phó với tình huống sợ hãi',
    ],
    agenda: [
      'Xây dựng thang phơi bầy',
      'Thực hành phơi bầy trong buổi',
      'Lập kế hoạch phơi bầy giữa các buổi',
    ],
    worksheetIds: [],
  }),
  Object.freeze({
    id: 'provider-m15',
    sourceId: 'provider-guide',
    number: 15,
    title: 'Problem Solving',
    printedPage: 112,
    pdfPage: 112,
    objectives: [
      'Phân tích vấn đề theo nhiều góc nhìn',
      'Chọn và thử nghiệm giải pháp khả thi',
    ],
    agenda: [
      'Xác định vấn đề cần giải quyết',
      'Tìm các giải pháp khả thi',
      'Đánh giá lợi ích và chi phí của các lựa chọn',
      'Chọn giải pháp và xác định bước thực hiện',
    ],
    worksheetIds: ['ws-solved-problem-solving', 'ws-pros-and-cons'],
  }),
  Object.freeze({
    id: 'provider-m16',
    sourceId: 'provider-guide',
    number: 16,
    title: 'Relaxation',
    printedPage: 119,
    pdfPage: 119,
    objectives: [
      'Dạy các kỹ thuật thư giãn cơ tiến trình và thở sâu',
      'Thực hành hình ảnh tưởng tượng để thư giãn',
    ],
    agenda: [
      'Thư giãn cơ tiến trình',
      'Kỹ thuật thở sâu',
      'Thực hành hình ảnh tưởng tượng',
    ],
    worksheetIds: [
      'ws-tensing-instructions',
      'ws-deep-breathing',
      'ws-imagery-scripts',
      'ws-imagery-meadows',
    ],
  }),
  Object.freeze({
    id: 'provider-m17',
    sourceId: 'provider-guide',
    number: 17,
    title: 'Adaptation of bCBT for Special Clinical Populations',
    printedPage: 129,
    pdfPage: 129,
    objectives: [
      'Điều chỉnh CBT ngắn hạn cho các nhóm lâm sàng đặc biệt',
      'Nhận diện các yếu tố cần lưu ý về mức độ chăm sóc',
    ],
    agenda: [
      'Điều chỉnh CBT ngắn hạn cho nhóm đặc biệt',
      'Cân nhắc mức chăm sóc và chuyển tuyến',
    ],
    worksheetIds: [],
  }),
  Object.freeze({
    id: 'provider-m18',
    sourceId: 'provider-guide',
    number: 18,
    title: 'Ending Treatment and Maintaining Changes',
    printedPage: 134,
    pdfPage: 134,
    objectives: [
      'Đánh giá tiến triển điều trị và chuẩn bị kết thúc',
      'Hoàn thành kế hoạch phòng ngừa tái phát',
      'Lên lịch các buổi tự quản lý',
    ],
    agenda: [
      'Đánh giá tiến triển điều trị',
      'Hoàn thành kế hoạch phòng ngừa tái phát',
      'Giới thiệu và lên lịch các buổi tự quản lý',
    ],
    worksheetIds: ['ws-self-management-time-guide', 'ws-rating-moods'],
  }),
]);

/* ──────────────────────────────────────────────────────────────────────────
 * Module — Therapist Guide (14 module)
 *
 * Trang in lấy từ header mỗi trang của file PDF. Trang PDF lệch trang in vì
 * cuốn sách có lề trước (PDF 7 → trang in 6).
 * ────────────────────────────────────────────────────────────────────────── */

const THERAPIST_MODULES: readonly CbtModule[] = Object.freeze([
  Object.freeze({
    id: 'therapist-m01',
    sourceId: 'therapist-guide',
    number: 1,
    title: 'Introduction to Brief Cognitive Behavioral Therapy (CBT)',
    printedPage: 6,
    pdfPage: 7,
    objectives: [
      'Hiểu CBT và quy trình cung cấp dịch vụ CBT ngắn hạn',
      'Mô tả cấu trúc một buổi CBT ngắn hạn điển hình',
    ],
    agenda: [
      'Giới thiệu CBT ngắn hạn và mô hình CBT',
      'Cấu trúc buổi trị liệu và các module liên quan',
    ],
    worksheetIds: ['tw-cbt-model'],
  }),
  Object.freeze({
    id: 'therapist-m02',
    sourceId: 'therapist-guide',
    number: 2,
    title: 'Using Supervision',
    printedPage: 10,
    pdfPage: 11,
    objectives: [
      'Thảo luận tầm quan trọng của giám số trong huấn luyện CBT',
      'Xác định các vai trò và chức năng trong giám số lâm sàng',
    ],
    agenda: [
      'Vai trò của giám số trong thực hành CBT',
      'Cấu trúc buổi giám số và chuẩn bị hồ sơ',
    ],
    worksheetIds: [],
  }),
  Object.freeze({
    id: 'therapist-m03',
    sourceId: 'therapist-guide',
    number: 3,
    title: 'Nonspecific Factors in Brief CBT',
    printedPage: 13,
    pdfPage: 14,
    objectives: [
      'Nhận diện các yếu tố đặc thù trong trị liệu CBT ngắn hạn',
      'Thực hành các kỹ năng trò chuyện trị liệu cơ bản',
    ],
    agenda: [
      'Các yếu tố đặc thù trong trị liệu CBT ngắn hạn',
      'Kỹ năng phỏng vấn và xây dựng khung điều trị',
    ],
    worksheetIds: [],
  }),
  Object.freeze({
    id: 'therapist-m04',
    sourceId: 'therapist-guide',
    number: 4,
    title: 'Case Conceptualization and Treatment Planning',
    printedPage: 18,
    pdfPage: 19,
    objectives: [
      'Xây dựng khung nhận thức hành vi cho trường hợp lâm sàng',
      'Lập kế hoạch điều trị dựa trên nhận thức hành vi',
      'Áp dụng mô hình ABC trong phân tích chức năng',
    ],
    agenda: [
      'Thu thập thông tin và lập hồ sơ bệnh nhân',
      'Phân tích chức năng bằng mô hình ABC',
      'Xác định vấn đề mục tiêu và các kỹ năng cần dạy',
      'Lập kế hoạch điều trị',
    ],
    worksheetIds: ['tw-functional-assessment-abc'],
  }),
  Object.freeze({
    id: 'therapist-m05',
    sourceId: 'therapist-guide',
    number: 5,
    title: 'Orienting the Patient to Brief CBT',
    printedPage: 28,
    pdfPage: 27,
    objectives: [
      'Giải thích mô hình CBT cho bệnh nhân theo cách dễ hiểu',
      'Thiết lập kỳ vọng thực tế về quá trình điều trị',
    ],
    agenda: [
      'Định hướng bệnh nhân vào mô hình CBT',
      'Thiết lập kỳ vọng và mục tiêu ban đầu',
    ],
    worksheetIds: ['tw-cbt-model'],
  }),
  Object.freeze({
    id: 'therapist-m06',
    sourceId: 'therapist-guide',
    number: 6,
    title: 'Goal Setting',
    printedPage: 32,
    pdfPage: 31,
    objectives: [
      'Xác định mục tiêu điều trị cụ thể và đo lường được',
      'Hợp tác với bệnh nhân để thiết lập mục tiêu',
    ],
    agenda: [
      'Đặt mục tiêu cùng bệnh nhân',
      'Viết lại mục tiêu theo dạng đo lường được',
    ],
    worksheetIds: [],
  }),
  Object.freeze({
    id: 'therapist-m07',
    sourceId: 'therapist-guide',
    number: 7,
    title: 'Agenda Setting',
    printedPage: 36,
    pdfPage: 35,
    objectives: [
      'Xây dựng và ưu tiên agenda cho buổi trị liệu',
      'Quản lý thời gian các mục trong agenda',
    ],
    agenda: [
      'Kiểm tra tâm trạng bệnh nhân',
      'Nối buổi trước với buổi hiện tại (bridging)',
      'Đặt agenda và sắp xếp thứ tự ưu tiên',
      'Rà soát bài tập buổi trước',
    ],
    worksheetIds: ['tw-bridging-sessions'],
  }),
  Object.freeze({
    id: 'therapist-m08',
    sourceId: 'therapist-guide',
    number: 8,
    title: 'Homework',
    printedPage: 40,
    pdfPage: 39,
    objectives: [
      'Đặt bài tập giữa các buổi và giải thích lý do',
      'Rà soát và khắc phục khó khăn khi bệnh nhân không hoàn thành bài tập',
    ],
    agenda: [
      'Đặt bài tập cụ thể, có thể đo lường',
      'Rà soát bài tập buổi trước',
      'Giải quyết trở ngại khiến bệnh nhân không hoàn thành',
    ],
    worksheetIds: [],
  }),
  Object.freeze({
    id: 'therapist-m09',
    sourceId: 'therapist-guide',
    number: 9,
    title: 'Identifying Maladaptive Thoughts and Beliefs',
    printedPage: 44,
    pdfPage: 43,
    objectives: [
      'Nhận diện các kiểu suy nghĩ không hỗ trợ',
      'Ghi nhận suy nghĩ tự động và "hot thought" trong tình huống cụ thể',
    ],
    agenda: [
      'Hướng dẫn bệnh nhân nhận diện suy nghĩ không hỗ trợ',
      'Thực hành với sự kiện trong tuần qua',
      'Thực hành sử dụng các câu hỏi hữu ích',
    ],
    worksheetIds: [
      'tw-thought-record-3col',
      'tw-cognitive-distortions',
      'tw-helpful-questions',
    ],
  }),
  Object.freeze({
    id: 'therapist-m10',
    sourceId: 'therapist-guide',
    number: 10,
    title: 'Challenging Maladaptive Thoughts and Beliefs',
    printedPage: 54,
    pdfPage: 53,
    objectives: [
      'Thực hành các kỹ thuật phản biện suy nghĩ không hỗ trợ',
      'Hoàn thành bản ghi nhận suy nghĩ 7 cột',
    ],
    agenda: [
      'Chống lại suy nghĩ không hỗ trợ',
      'Hoàn thành bản ghi nhận suy nghĩ 7 cột trong buổi',
      'Đánh giá lại tâm trạng sau khi phản biện',
    ],
    worksheetIds: ['tw-thought-record-7col'],
  }),
  Object.freeze({
    id: 'therapist-m11',
    sourceId: 'therapist-guide',
    number: 11,
    title: 'Behavioral Activation',
    printedPage: 60,
    pdfPage: 59,
    objectives: [
      'Giải thích mối liên hệ giữa tâm trạng và hành vi',
      'Xác định các hoạt động có thể cải thiện tâm trạng',
      'Lập kế hoạch hoạt động và khắc phục trở ngại',
    ],
    agenda: [
      'Giới thiệu Behavioral Activation và khám phá hoạt động có thể giúp cải thiện tâm trạng',
      'Theo dõi tâm trạng và hoạt động',
      'Lập kế hoạch hoạt động và xử lý trở ngại',
    ],
    worksheetIds: [
      'tw-activities-checklist',
      'tw-mood-and-behavior',
      'tw-mood-monitoring-activity-chart',
    ],
  }),
  Object.freeze({
    id: 'therapist-m12',
    sourceId: 'therapist-guide',
    number: 12,
    title: 'Problem Solving',
    printedPage: 66,
    pdfPage: 65,
    objectives: [
      'Phân tích vấn đề theo nhiều góc nhìn',
      'Chọn và thử nghiệm giải pháp khả thi',
    ],
    agenda: [
      'Xác định vấn đề cần giải quyết',
      'Tìm các giải pháp khả thi',
      'Đánh giá lợi ích và chi phí của các lựa chọn',
      'Chọn giải pháp và xác định bước thực hiện',
    ],
    worksheetIds: ['tw-solved-problem-solving', 'tw-pros-and-cons'],
  }),
  Object.freeze({
    id: 'therapist-m13',
    sourceId: 'therapist-guide',
    number: 13,
    title: 'Relaxation',
    printedPage: 73,
    pdfPage: 72,
    objectives: [
      'Dạy các kỹ thuật thư giãn cơ tiến trình và thở sâu',
      'Thực hành hình ảnh tưởng tượng để thư giãn',
    ],
    agenda: [
      'Thư giãn cơ tiến trình',
      'Kỹ thuật thở sâu',
      'Thực hành hình ảnh tưởng tượng',
    ],
    worksheetIds: [
      'tw-tensing-instructions',
      'tw-deep-breathing',
      'tw-imagery-scripts',
      'tw-imagery-meadows',
    ],
  }),
  Object.freeze({
    id: 'therapist-m14',
    sourceId: 'therapist-guide',
    number: 14,
    title: 'Ending Treatment and Maintaining Changes',
    printedPage: 82,
    pdfPage: 81,
    objectives: [
      'Đánh giá tiến triển điều trị và chuẩn bị kết thúc',
      'Hoàn thành kế hoạch phòng ngừa tái phát',
      'Lên lịch các buổi tự quản lý',
    ],
    agenda: [
      'Đánh giá tiến triển điều trị',
      'Hoàn thành kế hoạch phòng ngừa tái phát',
      'Giới thiệu và lên lịch các buổi tự quản lý',
    ],
    worksheetIds: ['tw-self-management-time-guide', 'tw-rating-moods'],
  }),
]);

/* ──────────────────────────────────────────────────────────────────────────
 * Program — 2 outline mẫu ở Appendix B
 *
 * Nội dung buổi bám sát chữ trong sách (Provider pp.161-164). Mục tiêu và
 * agenda được tách từ danh sách bước mà sách liệt kê cho từng buổi.
 *
 * KHÔNG gán `durationMin` — sách không nói buổi dài bao nhiêu phút.
 * ────────────────────────────────────────────────────────────────────────── */

const PROGRAMS: readonly CbtProgram[] = Object.freeze([
  Object.freeze({
    id: 'brief-cbt-depression',
    title: 'Brief CBT — Trầm cảm',
    sourceId: 'provider-guide',
    sourceRef: 'Provider Guide — Appendix B, Sample Brief CBT Outline #1 (trang in 161-162)',
    sessionCount: 8,
    sessionDurationMin: null,
    modules: Object.freeze([
      'provider-m07',
      'provider-m08',
      'provider-m09',
      'provider-m13',
      'provider-m11',
      'provider-m12',
      'provider-m18',
    ]),
    sessions: Object.freeze([
      Object.freeze({
        referenceId: 'brief-cbt-depression-s1',
        number: 1,
        title: 'Buổi 1 — Thiết lập quan hệ và đặt mục tiêu',
        objectives: Object.freeze([
          'Thiết lập quan hệ trị liệu',
          'Xác định vấn đề chính của bệnh nhân',
          'Giới thiệu Cognitive Behavioral Therapy và mô hình nhận thức - hành vi',
          'Mô tả vấn đề trong bối cảnh của mô hình',
          'Đặt mục tiêu',
        ]),
        agenda: Object.freeze([
          'Kiểm tra tâm trạng',
          'Thiết lập quan hệ trị liệu',
          'Giới thiệu CBT và mô hình nhận thức - hành vi',
          'Đặt mục tiêu',
          'Nhận phản hồi từ bệnh nhân',
        ]),
        moduleId: 'provider-m07',
      }),
      Object.freeze({
        referenceId: 'brief-cbt-depression-s2',
        number: 2,
        title: 'Buổi 2 — Giới thiệu Behavioral Activation',
        objectives: Object.freeze([
          'Kiểm tra tâm trạng',
          'Giới thiệu Behavioral Activation',
          'Khám phá các hoạt động có thể cải thiện tâm trạng',
        ]),
        agenda: Object.freeze([
          'Kiểm tra tâm trạng',
          'Giới thiệu Behavioral Activation',
          'Khám phá hoạt động cải thiện tâm trạng',
          'Đặt bài tập: theo dõi tâm trạng và hoạt động',
          'Nhận phản hồi từ bệnh nhân',
        ]),
        moduleId: 'provider-m13',
      }),
      Object.freeze({
        referenceId: 'brief-cbt-depression-s3',
        number: 3,
        title: 'Buổi 3 — Lập kế hoạch hoạt động',
        objectives: Object.freeze([
          'Kiểm tra tâm trạng',
          'Rà soát bảng theo dõi tâm trạng và hoạt động',
          'Lập kế hoạch hoạt động sẽ thực hiện ở đâu và như thế nào',
          'Khắc phục khó khăn khi hoàn thành hoạt động',
        ]),
        agenda: Object.freeze([
          'Kiểm tra tâm trạng',
          'Rà soát theo dõi tâm trạng và hoạt động',
          'Lập kế hoạch hoạt động',
          'Khắc phục trở ngại khi hoàn thành hoạt động',
          'Giao bài tập: 1 bài tập Behavioral Activation',
          'Nhận phản hồi từ bệnh nhân',
        ]),
        moduleId: 'provider-m13',
      }),
      Object.freeze({
        referenceId: 'brief-cbt-depression-s4',
        number: 4,
        title: 'Buổi 4 — Bản ghi nhận suy nghĩ 3 cột và "hot thought"',
        objectives: Object.freeze([
          'Kiểm tra tâm trạng',
          'Rà soát Behavioral Activation',
          'Giới thiệu bản ghi nhận suy nghĩ 3 cột và ý tưởng "hot thought"',
          'Thực hành bản ghi 3 cột với sự kiện trong tuần qua',
        ]),
        agenda: Object.freeze([
          'Kiểm tra tâm trạng',
          'Rà soát Behavioral Activation',
          'Giới thiệu bản ghi nhận suy nghĩ 3 cột và "hot thought"',
          'Thực hành với sự kiện trong tuần qua',
          'Bài tập: 1 behavioral activation, 1 bản ghi nhận suy nghĩ 3 cột',
          'Nhận phản hồi từ bệnh nhân',
        ]),
        moduleId: 'provider-m11',
      }),
      Object.freeze({
        referenceId: 'brief-cbt-depression-s5',
        number: 5,
        title: 'Buổi 5 — Kiểu suy nghĩ không hỗ trợ và phản biện "hot thought"',
        objectives: Object.freeze([
          'Kiểm tra tâm trạng',
          'Thảo luận tiến triển điều trị và kết thúc',
          'Rà soát bài tập',
          'Giới thiệu các kiểu suy nghĩ không hỗ trợ',
          'Hoàn thành bản ghi 3 cột trong buổi và xác định "hot thought"',
          'Giới thiệu khái niệm phản biện "hot thought"',
        ]),
        agenda: Object.freeze([
          'Kiểm tra tâm trạng',
          'Thảo luận tiến triển điều trị và kết thúc',
          'Rà soát bài tập',
          'Giới thiệu các kiểu suy nghĩ không hỗ trợ',
          'Hoàn thành bản ghi 3 cột và xác định "hot thought"',
          'Giới thiệu cách phản biện "hot thought"',
          'Bài tập: 1 behavioral activation, 1 bản ghi nhận suy nghĩ 3 cột',
          'Nhận phản hồi từ bệnh nhân',
        ]),
        moduleId: 'provider-m12',
      }),
      Object.freeze({
        referenceId: 'brief-cbt-depression-s6',
        number: 6,
        title: 'Buổi 6 — Phản biện suy nghĩ và bản ghi 7 cột',
        objectives: Object.freeze([
          'Kiểm tra tâm trạng',
          'Rà soát bài tập',
          'Giới thiệu phản biện suy nghĩ và bản ghi nhận suy nghĩ 7 cột',
          'Hoàn thành bản ghi 7 cột trong buổi',
          'Giới thiệu khái niệm phản biện "hot thought"',
        ]),
        agenda: Object.freeze([
          'Kiểm tra tâm trạng',
          'Rà soát bài tập',
          'Giới thiệu phản biện suy nghĩ và bản ghi 7 cột',
          'Hoàn thành bản ghi 7 cột trong buổi',
          'Giới thiệu khái niệm phản biện "hot thought"',
          'Bài tập: 1 behavioral activation, 1 bản ghi nhận suy nghĩ 3 cột',
          'Nhận phản hồi từ bệnh nhân',
        ]),
        moduleId: 'provider-m12',
      }),
      Object.freeze({
        referenceId: 'brief-cbt-depression-s7',
        number: 7,
        title: 'Buổi 7 — Thực hành bản ghi 7 cột',
        objectives: Object.freeze([
          'Kiểm tra tâm trạng',
          'Rà soát bài tập',
          'Hoàn thành bản ghi 7 cột trong buổi (bệnh nhân tự viết và nói qua từng bước)',
        ]),
        agenda: Object.freeze([
          'Kiểm tra tâm trạng',
          'Rà soát bài tập',
          'Hoàn thành bản ghi 7 cột trong buổi',
          'Bài tập: 1 behavioral activation, 1 bản ghi nhận suy nghĩ 7 cột',
          'Nhận phản hồi từ bệnh nhân',
        ]),
        moduleId: 'provider-m12',
      }),
      Object.freeze({
        referenceId: 'brief-cbt-depression-s8',
        number: 8,
        title: 'Buổi 8 — Kết thúc điều trị và phòng ngừa tái phát',
        objectives: Object.freeze([
          'Kiểm tra tâm trạng',
          'Rà soát bài tập',
          'Rà soát tiến triển điều trị',
          'Hoàn thành phòng ngừa tái phát',
          'Giới thiệu và lên lịch các buổi tự quản lý',
        ]),
        agenda: Object.freeze([
          'Kiểm tra tâm trạng',
          'Rà soát bài tập',
          'Rà soát tiến triển điều trị',
          'Hoàn thành phòng ngừa tái phát',
          'Giới thiệu và lên lịch các buổi tự quản lý',
          'Bài tập: buổi tự quản lý',
        ]),
        moduleId: 'provider-m18',
      }),
    ]),
  }),
  Object.freeze({
    id: 'brief-cbt-anxiety',
    title: 'Brief CBT — Lo âu',
    sourceId: 'provider-guide',
    sourceRef: 'Provider Guide — Appendix B, Sample Brief CBT Outline #2 (trang in 163-164)',
    sessionCount: 8,
    sessionDurationMin: null,
    modules: Object.freeze([
      'provider-m07',
      'provider-m08',
      'provider-m09',
      'provider-m16',
      'provider-m11',
      'provider-m12',
      'provider-m18',
    ]),
    sessions: Object.freeze([
      Object.freeze({
        referenceId: 'brief-cbt-anxiety-s1',
        number: 1,
        title: 'Buổi 1 — Thiết lập quan hệ và đặt mục tiêu',
        objectives: Object.freeze([
          'Thiết lập quan hệ trị liệu',
          'Xác định vấn đề chính của bệnh nhân',
          'Giới thiệu Cognitive Behavioral Therapy và mô hình nhận thức - hành vi',
          'Mô tả vấn đề trong bối cảnh của mô hình',
          'Đặt mục tiêu',
        ]),
        agenda: Object.freeze([
          'Kiểm tra tâm trạng',
          'Thiết lập quan hệ trị liệu',
          'Giới thiệu CBT và mô hình nhận thức - hành vi',
          'Đặt mục tiêu',
          'Nhận phản hồi từ bệnh nhân',
        ]),
        moduleId: 'provider-m07',
      }),
      Object.freeze({
        referenceId: 'brief-cbt-anxiety-s2',
        number: 2,
        title: 'Buổi 2 — Thư giãn cơ tiến trình',
        objectives: Object.freeze([
          'Kiểm tra tâm trạng',
          'Giới thiệu và thực hành thư giãn cơ tiến trình',
        ]),
        agenda: Object.freeze([
          'Kiểm tra tâm trạng',
          'Giới thiệu và thực hành thư giãn cơ tiến trình',
          'Bài tập: lên kế hoạch hai lần trong tuần thực hành thư giãn cơ tiến trình',
          'Nhận phản hồi từ bệnh nhân',
        ]),
        moduleId: 'provider-m16',
      }),
      Object.freeze({
        referenceId: 'brief-cbt-anxiety-s3',
        number: 3,
        title: 'Buổi 3 — Thư giãn cơ tiến trình và hình ảnh tưởng tượng',
        objectives: Object.freeze([
          'Kiểm tra tâm trạng',
          'Rà soát thư giãn cơ tiến trình',
          'Giới thiệu và thực hành hình ảnh tưởng tượng',
        ]),
        agenda: Object.freeze([
          'Kiểm tra tâm trạng',
          'Rà soát thư giãn cơ tiến trình',
          'Giới thiệu và thực hành hình ảnh tưởng tượng',
          'Bài tập: 1 thư giãn cơ tiến trình, 1 bài tập hình ảnh tưởng tượng',
          'Nhận phản hồi từ bệnh nhân',
        ]),
        moduleId: 'provider-m16',
      }),
      Object.freeze({
        referenceId: 'brief-cbt-anxiety-s4',
        number: 4,
        title: 'Buổi 4 — Bản ghi nhận suy nghĩ 3 cột và "hot thought"',
        objectives: Object.freeze([
          'Kiểm tra tâm trạng',
          'Rà soát hình ảnh tưởng tượng',
          'Giới thiệu bản ghi nhận suy nghĩ 3 cột và ý tưởng "hot thought"',
          'Thực hành bản ghi 3 cột với sự kiện trong tuần qua',
        ]),
        agenda: Object.freeze([
          'Kiểm tra tâm trạng',
          'Rà soát hình ảnh tưởng tượng',
          'Giới thiệu bản ghi nhận suy nghĩ 3 cột và "hot thought"',
          'Thực hành với sự kiện trong tuần qua',
          'Bài tập: 1 kỹ thuật thư giãn, 1 bản ghi nhận suy nghĩ 3 cột',
          'Nhận phản hồi từ bệnh nhân',
        ]),
        moduleId: 'provider-m11',
      }),
      Object.freeze({
        referenceId: 'brief-cbt-anxiety-s5',
        number: 5,
        title: 'Buổi 5 — Distortion nhận thức và phản biện "hot thought"',
        objectives: Object.freeze([
          'Kiểm tra tâm trạng',
          'Thảo luận tiến triển điều trị và kết thúc',
          'Rà soát bài tập',
          'Giới thiệu các distortion nhận thức',
          'Hoàn thành bản ghi 3 cột trong buổi và xác định "hot thought"',
          'Giới thiệu khái niệm phản biện "hot thought"',
        ]),
        agenda: Object.freeze([
          'Kiểm tra tâm trạng',
          'Thảo luận tiến triển điều trị và kết thúc',
          'Rà soát bài tập',
          'Giới thiệu các distortion nhận thức',
          'Hoàn thành bản ghi 3 cột và xác định "hot thought"',
          'Giới thiệu cách phản biện "hot thought"',
          'Bài tập: 2 kỹ thuật thư giãn, 1 bản ghi nhận suy nghĩ 3 cột',
          'Nhận phản hồi từ bệnh nhân',
        ]),
        moduleId: 'provider-m12',
      }),
      Object.freeze({
        referenceId: 'brief-cbt-anxiety-s6',
        number: 6,
        title: 'Buổi 6 — Phản biện suy nghĩ và bản ghi 7 cột',
        objectives: Object.freeze([
          'Kiểm tra tâm trạng',
          'Rà soát bài tập',
          'Giới thiệu phản biện suy nghĩ và bản ghi nhận suy nghĩ 7 cột',
          'Hoàn thành bản ghi 7 cột trong buổi',
          'Giới thiệu khái niệm phản biện "hot thought"',
        ]),
        agenda: Object.freeze([
          'Kiểm tra tâm trạng',
          'Rà soát bài tập',
          'Giới thiệu phản biện suy nghĩ và bản ghi 7 cột',
          'Hoàn thành bản ghi 7 cột trong buổi',
          'Giới thiệu khái niệm phản biện "hot thought"',
          'Bài tập: 2 kỹ thuật thư giãn, 1 bản ghi nhận suy nghĩ 3 cột',
          'Nhận phản hồi từ bệnh nhân',
        ]),
        moduleId: 'provider-m12',
      }),
      Object.freeze({
        referenceId: 'brief-cbt-anxiety-s7',
        number: 7,
        title: 'Buổi 7 — Thực hành bản ghi 7 cột',
        objectives: Object.freeze([
          'Kiểm tra tâm trạng',
          'Rà soát bài tập',
          'Hoàn thành bản ghi 7 cột trong buổi',
        ]),
        agenda: Object.freeze([
          'Kiểm tra tâm trạng',
          'Rà soát bài tập',
          'Hoàn thành bản ghi 7 cột trong buổi',
          'Bài tập: 2 kỹ thuật thư giãn, 1 bản ghi nhận suy nghĩ 7 cột',
          'Nhận phản hồi từ bệnh nhân',
        ]),
        moduleId: 'provider-m12',
      }),
      Object.freeze({
        referenceId: 'brief-cbt-anxiety-s8',
        number: 8,
        title: 'Buổi 8 — Kết thúc điều trị và phòng ngừa tái phát',
        objectives: Object.freeze([
          'Kiểm tra tâm trạng',
          'Rà soát bài tập',
          'Rà soát tiến triển điều trị',
          'Hoàn thành phòng ngừa tái phát',
          'Giới thiệu và lên lịch các buổi tự quản lý',
        ]),
        agenda: Object.freeze([
          'Kiểm tra tâm trạng',
          'Rà soát bài tập',
          'Rà soát tiến triển điều trị',
          'Hoàn thành phòng ngừa tái phát',
          'Giới thiệu và lên lịch các buổi tự quản lý',
          'Bài tập: buổi tự quản lý',
        ]),
        moduleId: 'provider-m18',
      }),
    ]),
  }),
]);

/* ──────────────────────────────────────────────────────────────────────────
 * Catalog + truy vấn
 * ────────────────────────────────────────────────────────────────────────── */

const CATALOG: CbtReferenceCatalog = Object.freeze({
  version: CBT_REFERENCE_VERSION,
  sources: SOURCES,
  modules: Object.freeze([...PROVIDER_MODULES, ...THERAPIST_MODULES]),
  programs: PROGRAMS,
  worksheets: WORKSHEETS,
});

/** Catalog đầy đủ. Trả về cùng object mọi lần (bất biến). */
export function getCbtReferenceCatalog(): CbtReferenceCatalog {
  return CATALOG;
}

/** Tìm nguồn theo ID. */
export function findSource(id: string | undefined | null): CbtSource | null {
  if (!id) return null;
  return SOURCES.find((source) => source.id === id) ?? null;
}

/** Module của một nguồn. Không truyền `sourceId` → module của cả 2 nguồn. */
export function listModules(sourceId?: CbtSourceId | null): readonly CbtModule[] {
  if (!sourceId) return CATALOG.modules;
  return CATALOG.modules.filter((module) => module.sourceId === sourceId);
}

/** Module của một nguồn — tên tường minh cho call site cần lọc theo sách. */
export function getModulesBySource(sourceId: CbtSourceId | null | undefined): readonly CbtModule[] {
  return listModules(sourceId);
}

/** Tìm module theo nguồn + số thứ tự trong sách. */
export function findModule(
  sourceId: string | undefined | null,
  number: number,
): CbtModule | null {
  if (!sourceId) return null;
  return (
    CATALOG.modules.find((module) => module.sourceId === sourceId && module.number === number) ?? null
  );
}

/** Tìm module theo ID đầy đủ (`provider-m13`). */
export function findModuleById(id: string | undefined | null): CbtModule | null {
  if (!id) return null;
  return CATALOG.modules.find((module) => module.id === id) ?? null;
}

/** Toàn bộ worksheet của catalog. */
export function listWorksheets(sourceId?: CbtSourceId | null): readonly CbtWorksheet[] {
  if (!sourceId) return CATALOG.worksheets;
  return CATALOG.worksheets.filter((worksheet) => worksheet.sourceId === sourceId);
}

/** Tìm worksheet theo ID. */
export function getWorksheet(id: string | undefined | null): CbtWorksheet | null {
  if (!id) return null;
  return CATALOG.worksheets.find((worksheet) => worksheet.id === id) ?? null;
}

/** Toàn bộ chương trình nguồn (2 outline Appendix B). */
export function listPrograms(sourceId?: CbtSourceId | null): readonly CbtProgram[] {
  if (!sourceId) return CATALOG.programs;
  return CATALOG.programs.filter((program) => program.sourceId === sourceId);
}

/** Tìm chương trình theo ID. */
export function findProgram(id: string | undefined | null): CbtProgram | null {
  if (!id) return null;
  return CATALOG.programs.find((program) => program.id === id) ?? null;
}

/** Buổi cụ thể của một chương trình. */
export function getProgramSession(
  programId: string | undefined | null,
  sessionNumber: number,
): CbtProgramSession | null {
  const program = findProgram(programId);
  if (!program) return null;
  return program.sessions.find((session) => session.number === sessionNumber) ?? null;
}

/**
 * Worksheet liên quan tới một buổi của chương trình.
 *
 * Dùng cho UI hiển thị "Tài liệu gợi ý cho buổi này".
 */
export function listSessionWorksheets(
  programId: string | undefined | null,
  sessionNumber: number,
): readonly CbtWorksheet[] {
  const session = getProgramSession(programId, sessionNumber);
  if (!session?.moduleId) return [];
  const module = findModuleById(session.moduleId);
  if (!module) return [];
  const ids = new Set(module.worksheetIds);
  return CATALOG.worksheets.filter((worksheet) => ids.has(worksheet.id));
}
