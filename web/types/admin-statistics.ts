/** Admin statistics workspace: one response shape per tab, all scoped by the same period. */

export type StatisticsPeriodKey = "7d" | "30d" | "90d" | "all";
export type StatisticsTab = "overview" | "students" | "tasks" | "modules" | "trial-tests" | "quizzes" | "task-builder";
export type StatisticsGranularity = "day" | "week" | "month";

export interface StatisticsPeriod {
  key: StatisticsPeriodKey;
  /** Length in local days; null for all time. */
  days: number | null;
  start: string | null;
  end: string;
  previous_start: string | null;
  previous_end: string | null;
  tz_offset_minutes: number;
}

/** A figure with the same figure for the period before; previous is null for all time. */
export interface StatisticsKpi<T = number> {
  value: T;
  previous: T | null;
}

export interface StatisticsThresholds {
  hard_task_min_attempts: number;
  hard_task_max_accuracy: number;
}

export interface StatisticsSeries<Point> {
  granularity: StatisticsGranularity;
  points: Point[];
}

export interface StatisticsBucket {
  start: string;
  end: string;
}

export interface ActivityPoint extends StatisticsBucket {
  attempts: number;
  correct: number;
  active_users: number;
  new_users: number;
  trial_attempts: number;
  trial_average: number | null;
}

export interface HeatmapCell {
  /** 0 is Monday. */
  weekday: number;
  hour: number;
  count: number;
}

export type JourneyStepKey = "registered" | "answered" | "completed_mini_lesson" | "returned" | "trial_test";

export interface StatisticsOverview {
  period: StatisticsPeriod;
  kpis: {
    active_users: StatisticsKpi;
    new_users: StatisticsKpi;
    attempts: StatisticsKpi;
    accuracy: StatisticsKpi<number | null>;
    trial_attempts: StatisticsKpi;
    trial_average: StatisticsKpi<number | null>;
  };
  series: StatisticsSeries<ActivityPoint>;
  heatmap: HeatmapCell[];
  journey: Array<{ key: JourneyStepKey; count: number }>;
  attention: {
    pending_reports: number;
    hard_tasks: number;
    churned_students: number;
    silent_new_students: number;
  };
  today: { online_now: number; active_users: number; attempts: number; new_users: number };
  totals: {
    users: number;
    modules: number;
    lessons: number;
    module_tasks: number;
    bank_tasks: number;
    trial_tests: number;
    quizzes: number;
    /** Saved task constructor collections, all time. */
    task_collections: number;
  };
  thresholds: StatisticsThresholds;
}

export interface StatisticsStudent {
  user_id: number;
  nickname: string | null;
  /** Present for super admins only. */
  email?: string | null;
  registered_at: string | null;
  last_seen_at: string | null;
  last_seen_path: string | null;
  page_visits: number;
  attempts: number;
  correct: number;
  accuracy: number | null;
  active_days: number;
  trial_attempts: number;
  trial_average: number | null;
  trial_drafts: number;
  trial_draft_answers: number;
  quiz_sessions: number;
  quiz_answers: number;
  quiz_correct: number;
  quiz_accuracy: number | null;
  has_quiz_history: boolean;
  /** Task constructor collections the user keeps (all time) and the bank tasks in them. */
  collections: number;
  collection_tasks: number;
  /** PDF and PPTX downloads in the period. */
  collection_downloads: number;
  total_solved: number;
  streak: number;
  is_admin: boolean;
  is_active: boolean;
  is_new: boolean;
  is_churned: boolean;
  never_active: boolean;
}

export interface StatisticsStudentActivity {
  user_id: number;
  nickname: string | null;
  email?: string | null;
  last_seen_at: string | null;
  last_seen_path: string | null;
  last_seen_label: string | null;
  visit_tracking_enabled: boolean;
  /** Visits older than this are deleted by the daily maintenance job. */
  visit_retention_days: number;
  visits: Array<{
    id: number;
    path: string;
    label: string;
    visited_at: string | null;
  }>;
  drafts: Array<{
    trial_test_id: number;
    title: string;
    answers_count: number;
    current_task_index: number;
    updated_at: string | null;
  }>;
  quizzes: Array<{
    session_id: number;
    title: string;
    joined_at: string | null;
    is_finished: boolean;
    answers: number;
    correct: number;
  }>;
  /** The user's latest task constructor collections. */
  collections?: Array<{
    collection_id: number;
    title: string;
    task_count: number;
    pptx_font: string;
    updated_at: string | null;
  }>;
}

export interface StatisticsStudents {
  period: StatisticsPeriod;
  summary: {
    total: number;
    active: number;
    new: number;
    returning: number | null;
    churned: number | null;
    never_active: number;
    average_active_days: number | null;
    median_attempts: number | null;
  };
  series: StatisticsSeries<ActivityPoint>;
  activity_distribution: Array<{ key: string; count: number }>;
  achievements: Array<{ id: string; name: string; count: number }>;
  students: StatisticsStudent[];
  truncated: boolean;
  emails_visible: boolean;
}

export interface StatisticsBreakdown {
  key: string;
  attempts: number;
  correct: number;
  tasks: number;
  accuracy: number | null;
}

export interface StatisticsTask {
  task_id: number;
  bank_task_id: number | null;
  deleted: boolean;
  text_preview: string;
  question_type: string;
  difficulty: string | null;
  topics: string[];
  location: {
    mini_index: number | null;
    lesson_id: number | null;
    lesson_title: string | null;
    lesson_number: number | null;
    section_name: string | null;
    module_id: number | null;
    module_name: string | null;
  };
  attempts: number;
  correct: number;
  accuracy: number | null;
  students: number;
  solved_students: number;
  first_attempts: number;
  first_correct: number;
  first_accuracy: number | null;
  reports: number;
  pending_reports: number;
  is_hard: boolean;
}

export interface StatisticsTasks {
  period: StatisticsPeriod;
  summary: {
    attempts: number;
    accuracy: number | null;
    first_attempts: number;
    first_accuracy: number | null;
    students: number;
    tasks_attempted: number;
    tasks_total: number;
    hard_tasks: number;
    pending_reports: number;
  };
  by_type: StatisticsBreakdown[];
  by_difficulty: StatisticsBreakdown[];
  /** An empty key collects tasks without a topic. */
  by_topic: StatisticsBreakdown[];
  tasks: StatisticsTask[];
  truncated: boolean;
  thresholds: StatisticsThresholds;
}

interface ModuleActivity {
  /** Students who have ever answered here. */
  started: number;
  completed: number;
  tasks: number;
  /** Answers within the selected period. */
  attempts: number;
  correct: number;
  accuracy: number | null;
  active_students: number;
}

export interface StatisticsLesson extends ModuleActivity {
  id: number;
  title: string | null;
  lesson_number: number | null;
  section_name: string | null;
  minis: Array<{ id: number; mini_index: number; tasks: number; started: number; completed: number }>;
}

export interface StatisticsModule extends ModuleActivity {
  id: number;
  name: string;
  lessons_count: number;
  average_progress: number | null;
  lessons: StatisticsLesson[];
}

export interface StatisticsModules {
  period: StatisticsPeriod;
  summary: {
    modules: number;
    lessons: number;
    tasks: number;
    students_started: number;
    students_completed_lesson: number;
    attempts: number;
    accuracy: number | null;
  };
  modules: StatisticsModule[];
}

export interface TrialQuestionStat {
  task_id: number;
  number: number;
  deleted: boolean;
  text_preview: string;
  /** Attempts in the period that included the question; a blank answer counts as wrong. */
  answers: number;
  correct: number;
  skipped: number;
  accuracy: number | null;
}

export interface StatisticsTrialTest {
  id: number;
  title: string;
  folder: string | null;
  questions_count: number;
  attempts: number;
  students: number;
  average: number | null;
  median: number | null;
  best: number | null;
  last_completed_at: string | null;
  questions: TrialQuestionStat[];
}

export interface StatisticsTrialTests {
  period: StatisticsPeriod;
  summary: {
    attempts: StatisticsKpi;
    students: StatisticsKpi;
    average: StatisticsKpi<number | null>;
    median: number | null;
    best: number | null;
    tests_total: number;
    tests_taken: number;
  };
  series: StatisticsSeries<StatisticsBucket & { attempts: number; average: number | null }>;
  distribution: Array<{ from: number; to: number; count: number }>;
  tests: StatisticsTrialTest[];
  emails_visible: boolean;
  recent: Array<{
    result_id: number;
    user_id: number;
    nickname: string | null;
    email?: string | null;
    trial_test_id: number;
    title: string | null;
    score: number;
    total: number;
    percentage: number;
    completed_at: string | null;
  }>;
}

export interface StatisticsQuizzes {
  period: StatisticsPeriod;
  summary: {
    sessions: StatisticsKpi;
    participants: StatisticsKpi;
    answers: StatisticsKpi;
    accuracy: StatisticsKpi<number | null>;
    finished_sessions: number;
    guests: number;
    /** People who ran a game for others; «Жеке ойнау» players are not counted. */
    hosts: number;
    /** «Жеке ойнау» games (one player, no host) in the period. */
    solo_sessions?: number;
    quizzes_total: number;
    quizzes_played: number;
  };
  series: StatisticsSeries<StatisticsBucket & { sessions: number; participants: number }>;
  quizzes: Array<{
    quiz_id: number;
    title: string;
    sessions: number;
    participants: number;
    answers: number;
    accuracy: number | null;
    last_session_at: string | null;
  }>;
  /** Super admins see hosts' emails (recent[].host_email); other roles do not get them. */
  emails_visible?: boolean;
  recent: Array<{
    session_id: number;
    quiz_id: number;
    title: string;
    host_nickname: string | null;
    /** Super admins only. */
    host_email?: string | null;
    status: string;
    created_at: string | null;
    /** "solo": a «Жеке ойнау» game; "live": a hosted game. */
    mode?: "solo" | "live";
    participants: number;
    guests: number;
    answers: number;
    accuracy: number | null;
  }>;
}

/** Task constructor (/task-builder): saved collections and their PDF/PPTX downloads. */
export interface StatisticsConstructor {
  period: StatisticsPeriod;
  summary: {
    /** Made in the period, deleted ones included. `previous` is null before the constructor existed. */
    collections_created: StatisticsKpi;
    /** Deleted in the period (kept as rows since migration 0032). */
    collections_deleted: number;
    active_authors: StatisticsKpi;
    downloads: StatisticsKpi;
    /** Downloads of collections deleted before migration 0032: no collection to show them under. */
    orphan_downloads: number;
    /** Admins' part of the period's new collections and downloads; 0 when admins are left out. */
    admin_collections_created: number;
    admin_downloads: number;
    pdf_downloads: number;
    pptx_downloads: number;
    downloads_with_answers: number;
    with_answers_share: number | null;
    collections_total: number;
    non_empty_collections: number;
    empty_collections: number;
    authors_total: number;
    tasks_in_collections: number;
    unique_bank_tasks: number;
    bank_tasks_total: number;
    avg_tasks_per_collection: number | null;
    median_tasks_per_collection: number | null;
    max_tasks_per_collection: number | null;
    custom_header_count: number;
    custom_title_image_count: number;
    custom_background_image_count: number;
    custom_images_count: number;
    branded_count: number;
    branded_share: number | null;
  };
  series: StatisticsSeries<StatisticsBucket & {
    collections_created: number;
    pdf_downloads: number;
    pptx_downloads: number;
    downloads: number;
    active_authors: number;
  }>;
  by_font: Array<{ font: string; collections: number; share: number | null }>;
  /** Sections of the bank's topic tree (Логарифм, Стереометрия…), each with its root and busiest subtopics. */
  by_topic: Array<{
    topic: string;
    parent: string | null;
    collections: number;
    tasks: number;
    share: number | null;
    subtopics: Array<{ topic: string; tasks: number }>;
  }>;
  /** Tasks taken into two collections or more, those chosen by more authors first. */
  popular_tasks: Array<{
    bank_task_id: number;
    text_preview: string;
    question_type: string;
    difficulty: string | null;
    topics: string[];
    sources: string[];
    collections_count: number;
    authors_count: number;
  }>;
  authors: Array<{
    user_id: number;
    nickname: string | null;
    email?: string | null;
    is_admin: boolean;
    collections: number;
    collections_in_period: number;
    total_tasks: number;
    downloads: number;
    pdf_downloads: number;
    pptx_downloads: number;
    last_activity_at: string | null;
  }>;
  recent_collections: Array<{
    collection_id: number;
    title: string;
    header_text: string;
    user_id: number;
    nickname: string | null;
    email?: string | null;
    is_admin: boolean;
    task_count: number;
    pptx_font: string;
    has_title_image: boolean;
    has_background_image: boolean;
    downloads: number;
    total_downloads: number;
    created_at: string | null;
    updated_at: string | null;
    /** Set when its author deleted it. */
    deleted_at: string | null;
  }>;
  /** False until migration 0024 is applied: downloads read as zero then. */
  download_tracking_enabled: boolean;
  /** First day anyone used the constructor (local date). */
  launched_on: string | null;
  /** False when the previous period starts before `launched_on`: no growth arrows then. */
  comparable: boolean;
  emails_visible: boolean;
}

export interface StatisticsByTab {
  overview: StatisticsOverview;
  students: StatisticsStudents;
  tasks: StatisticsTasks;
  modules: StatisticsModules;
  "trial-tests": StatisticsTrialTests;
  quizzes: StatisticsQuizzes;
  "task-builder": StatisticsConstructor;
}

/** One live quiz game, question by question and player by player (/admin/statistics/quizzes/[sessionId]). */
export interface QuizSessionAnalysis {
  session: {
    session_id: number;
    quiz_id: number;
    title: string;
    host_nickname: string | null;
    /** Super admins only. */
    host_email?: string | null;
    status: string;
    shuffle_questions: boolean;
    /** "solo": a «Жеке ойнау» game; "live": a hosted game. */
    mode?: "solo" | "live";
    created_at: string | null;
    started_at: string | null;
    finished_at: string | null;
    last_activity_at: string | null;
    /** Still open but untouched for `thresholds.stale_hours`: the nightly run will close it. */
    stale: boolean;
  };
  summary: {
    questions: number;
    players: number;
    guests: number;
    finished_players: number;
    answers: number;
    correct: number;
    accuracy: number | null;
    timeouts: number;
    late: number;
    median_time_seconds: number | null;
    guessing_players: number;
    first_answer_at: string | null;
    last_answer_at: string | null;
  };
  thresholds: { fast_answer_seconds: number; guess_fast_share: number; guess_min_answers: number; stale_hours: number };
  questions: Array<{
    question_id: number;
    position: number;
    question_text: string;
    question_type: string;
    time_limit_seconds: number;
    options: Array<{ id: string; text: string }>;
    correct_answer: string;
    answers: number;
    correct: number;
    accuracy: number | null;
    median_time_seconds: number | null;
    timeouts: number;
    late: number;
    choices: Array<{ id: string; text: string; count: number; correct: boolean }>;
    other_answers: Array<{ answer: string; count: number; correct: boolean }>;
  }>;
  players: Array<{
    participant_id: number;
    rank: number;
    nickname: string;
    user_id: number | null;
    account_nickname: string | null;
    /** Super admins only. */
    email?: string | null;
    score: number;
    answers: number;
    correct: number;
    accuracy: number | null;
    is_finished: boolean;
    median_time_seconds: number | null;
    fast_answers: number;
    late: number;
    timeouts: number;
    guessing: boolean;
    joined_at: string | null;
    duration_seconds: number | null;
  }>;
  answers: Array<{
    participant_id: number;
    question_id: number;
    answer: string;
    timeout: boolean;
    correct: boolean;
    time_seconds: number;
    points: number;
  }>;
}
