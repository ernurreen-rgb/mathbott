export type QuestionType = "mcq" | "multi_select" | "input" | "tf";

export interface QuizOption {
  id: string; // "A", "B", "C", "D"
  text: string;
  is_correct?: boolean;
}

export interface QuizQuestion {
  id: number;
  quiz_id: number;
  question_text: string;
  question_type: QuestionType;
  options: QuizOption[];
  correct_answer?: string;
  accepted_answers?: string[];
  time_limit_seconds: number;
  points: number;
  sort_order: number;
  image_filename?: string | null;
  explanation?: string | null;
}

export interface Quiz {
  can_manage?: boolean;
  id: number;
  title: string;
  description: string;
  cover_image?: string | null;
  created_by: number;
  author_nickname?: string | null;
  question_count?: number;
  is_public: boolean;
  /** School grade 1–11; null when the quiz is not tied to one. */
  grade?: number | null;
  /** Catalog topic; an empty string means untagged. */
  topic?: string;
  /** Catalog only: the sum of the question time limits. */
  duration_seconds?: number;
  /** Catalog only: how many games were hosted from this quiz. */
  play_count?: number;
  created_at: string;
  updated_at: string;
}

export type QuizCatalogSort = "newest" | "popular";

export interface QuizCatalogQuery {
  scope: "all" | "mine";
  visibility?: "public" | "private";
  q?: string;
  grade?: number;
  topic?: string;
  untagged?: boolean;
  sort?: QuizCatalogSort;
  limit?: number;
  offset?: number;
}

export interface QuizCatalog {
  items: Quiz[];
  total: number;
  limit: number;
  offset: number;
  /** Each list counts the quizzes matching every other filter, so it shows what a click would return. */
  facets: {
    grades: Array<{ grade: number; count: number }>;
    topics: Array<{ topic: string; count: number }>;
    untagged: number;
  };
}

export interface QuizParticipant {
  id: number;
  session_id: number;
  user_id?: number | null;
  nickname: string;
  avatar_color: string;
  score: number;
  streak: number;
  correct_count: number;
  total_answered: number;
  is_finished: boolean;
  joined_at: string;
  last_active_at: string;
}

export interface QuizSession {
  id: number;
  quiz_id: number;
  host_id: number;
  host_nickname?: string;
  quiz_title?: string;
  quiz_description?: string;
  pin_code: string;
  status: "lobby" | "in_progress" | "finished";
  settings: Record<string, any>;
  started_at?: string | null;
  finished_at?: string | null;
  created_at: string;
  participants?: QuizParticipant[];
}

export interface QuizAnswerResult {
  is_correct: boolean;
  points_awarded: number;
  streak: number;
  total_score: number;
  correct_answer?: string | null;
  explanation?: string | null;
}

export interface QuestionAccuracyStat {
  question_id: number;
  question_text: string;
  sort_order: number;
  total_answers: number;
  correct_answers: number;
  avg_time: number;
}

export interface QuizSessionStats {
  session_id: number;
  total_players: number;
  leaderboard: QuizParticipant[];
  podium: QuizParticipant[];
  question_stats: QuestionAccuracyStat[];
}

export interface QuizAuth {
  email?: string;
  participantToken?: string;
}

export interface QuizPlayerCredentials {
  sessionId: number;
  participantId: number;
  token: string;
  nickname: string;
  avatarColor: string;
  accountEmail?: string;
}

export interface QuizReview {
  session_id: number;
  quiz_title: string;
  participant: QuizParticipant;
  items: Array<{ question: QuizQuestion; user_answer: string; is_correct: boolean }>;
}

export interface QuizPracticeResult {
  is_correct: boolean;
  correct_answer: string;
  explanation?: string | null;
}

export interface QuizPlayerProgress {
  status: QuizSession["status"];
  participant: QuizParticipant;
  question_count: number;
  current_question_index: number;
  current_question: QuizQuestion | null;
  deadline_at: number | null;
  server_now: number;
  result: QuizAnswerResult | null;
  // Optional while an older backend is still serving during a rolling deployment.
  session?: QuizPlayerSession;
  rank?: number | null;
}

export type QuizPlayerSession = Pick<QuizSession, "id" | "status" | "pin_code" | "quiz_title" | "host_nickname"> & {
  participants?: QuizParticipant[];
  quiz_id?: number;
  /** "solo": a «Жеке ойнау» game (one player, ends with «Қайта ойнау»); "live": a hosted game. */
  mode?: "solo" | "live";
};

export interface QuizAnswerResponse extends QuizAnswerResult {
  progress?: QuizPlayerProgress;
}

export interface QuizSessionSummary {
  id: number;
  quiz_id: number;
  host_id: number;
  host_nickname?: string;
  pin_code: string;
  status: "lobby" | "in_progress" | "finished";
  settings: Record<string, any>;
  started_at?: string | null;
  finished_at?: string | null;
  created_at: string;
  participant_count: number;
  finished_count: number;
  avg_score: number;
  max_score: number;
  top_participants: Array<{
    id: number;
    nickname: string;
    avatar_color: string;
    score: number;
    correct_count: number;
    total_answered: number;
    is_finished: boolean;
  }>;
}

export interface QuizSessionFullResults {
  session: QuizSession;
  participants: Array<QuizParticipant & {
    rank: number;
    accuracy_percent: number;
    answers?: Array<{
      participant_id: number;
      question_id: number;
      user_answer: string;
      is_correct: boolean;
      time_taken_seconds: number;
      points_awarded: number;
    }>;
  }>;
  question_stats: QuestionAccuracyStat[];
  total_players: number;
}

export interface UserQuizHistoryItem {
  participant_id: number;
  session_id: number;
  nickname: string;
  avatar_color: string;
  score: number;
  correct_count: number;
  total_answered: number;
  is_finished: boolean;
  joined_at: string;
  quiz_id: number;
  session_status: "lobby" | "in_progress" | "finished";
  pin_code: string;
  session_date: string;
  quiz_title: string;
  question_count: number;
  rank: number;
  total_participants: number;
  accuracy_percent: number;
  /** "solo": a «Жеке ойнау» game (the player alone); "live": a game someone hosted. */
  mode?: "solo" | "live";
}

/** The signed-in player's best finished game of one quiz (GET /api/quiz-sessions/user/best). */
export interface QuizBest {
  quiz_id: number;
  plays: number;
  best: { score: number; correct: number; total: number; session_id: number; played_at: string | null } | null;
}
