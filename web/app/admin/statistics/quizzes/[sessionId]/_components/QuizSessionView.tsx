"use client";

import { useMemo, useState } from "react";
import MathRender from "@/components/ui/MathRender";
import { plainMath } from "@/lib/quiz-analysis-export";
import type { QuizSessionAnalysis } from "@/types";
import styles from "../../../Statistics.module.css";
import { formatDateTime, formatNumber, formatPercent, hostLabel, QUIZ_STATUS_LABELS } from "../../../_components/format";
import { VIZ } from "../../../_components/palette";
import { Card, Empty, ShareBar, StatTile } from "../../../_components/primitives";

type Props = {
  data: QuizSessionAnalysis;
  /** Null while the viewer may not close games, or the game is already over. */
  onFinish: (() => void) | null;
  finishing: boolean;
  onExport: () => void;
  exporting: boolean;
};

type QuestionOrder = "game" | "hardest";
type PlayerFilter = "all" | "flagged";

const seconds = (value: number | null) => (value === null ? "—" : `${String(value).replace(".", ",")} с`);

function minutes(value: number | null): string {
  if (value === null) return "—";
  if (value < 60) return `${value} с`;
  const whole = Math.floor(value / 60);
  const rest = value % 60;
  return rest ? `${whole} мин ${rest} с` : `${whole} мин`;
}

/** The game's whole length, from its first answer to its last. */
function gameLength(first: string | null, last: string | null): string {
  if (!first || !last) return "—";
  const span = Math.round((new Date(last).getTime() - new Date(first).getTime()) / 1000);
  return Number.isFinite(span) && span >= 0 ? minutes(span) : "—";
}

export default function QuizSessionView({ data, onFinish, finishing, onExport, exporting }: Props) {
  const { session, summary, thresholds } = data;
  const host = hostLabel(session.host_nickname, session.host_email);
  const [order, setOrder] = useState<QuestionOrder>("game");
  const [playerFilter, setPlayerFilter] = useState<PlayerFilter>("all");
  const fast = String(thresholds.fast_answer_seconds).replace(".", ",");

  const questions = useMemo(() => {
    const list = [...data.questions];
    if (order === "hardest") list.sort((a, b) => (a.accuracy ?? 2) - (b.accuracy ?? 2) || a.position - b.position);
    return list;
  }, [data.questions, order]);
  const flagged = data.players.filter((player) => player.guessing || !player.is_finished);
  const players = playerFilter === "flagged" ? flagged : data.players;

  return <>
    <header className={styles.header}>
      <div>
        <h1 className={styles.title}>{session.title}</h1>
        <p className={styles.subtitle}>
          <strong>Ойын #{session.session_id}</strong>
          {` · ${formatDateTime(session.started_at || session.created_at)}`}
          {host.main ? ` · жүргізуші ${host.main}${host.sub ? ` (${host.sub})` : ""}` : ""}
          {session.mode === "solo" ? " · жеке ойын" : ""}
          {session.shuffle_questions ? " · сұрақтар араласқан" : ""}
          {" · "}
          <span className={styles.badge} data-tone={session.status === "finished" ? "good" : session.status === "in_progress" ? "accent" : undefined}>
            {QUIZ_STATUS_LABELS[session.status] || session.status}
          </span>
        </p>
      </div>
      <div className={styles.controls}>
        <button type="button" className={styles.button} onClick={onExport} disabled={exporting || !summary.players}>
          {exporting ? "Дайындалуда…" : "Excel жүктеу"}
        </button>
        {onFinish && (
          <button type="button" className={styles.button} onClick={onFinish} disabled={finishing}>
            {finishing ? "Аяқталуда…" : "Ойынды аяқтау"}
          </button>
        )}
      </div>
    </header>

    {session.stale && (
      <div role="status" className={styles.alert} style={{ marginBottom: 16 }}>
        <span>
          Ойын {thresholds.stale_hours} сағаттан астам қозғалыссыз, бірақ әлі аяқталмаған. Түнде ол өзі жабылады,
          ал оқушылар нәтижені аяқталған соң ғана көре алады.
        </span>
      </div>
    )}

    <div className={styles.tiles}>
      <StatTile label="Ойыншылар" value={formatNumber(summary.players)}
        hint="Ойынға қосылған оқушылар саны."
        note={<span>{formatNumber(summary.guests)} қонақ · {formatNumber(summary.finished_players)} аяқтады</span>} />
      <StatTile label="Дәлдік" value={formatPercent(summary.accuracy)} meter={summary.accuracy}
        hint="Барлық жауаптың ішіндегі дұрыс жауаптың үлесі."
        note={<span>{formatNumber(summary.correct)} / {formatNumber(summary.answers)} жауап</span>} />
      <StatTile label="Жауап уақыты" value={seconds(summary.median_time_seconds)}
        hint="Жауаптардың медианасы: жартысы осыдан тез, жартысы баяу берілген."
        note={<span>{formatNumber(summary.timeouts)} рет уақыт бітті · {formatNumber(summary.late)} кеш</span>} />
      <StatTile label="Тез басқандар" value={formatNumber(summary.guessing_players)}
        hint={`Жауаптарының кемінде ${Math.round(thresholds.guess_fast_share * 100)}%-ы ${fast} секундтан тез берілген ойыншылар: сұрақты оқымай, кездейсоқ басқан болуы мүмкін.`} />
      <StatTile label="Ойын ұзақтығы" value={gameLength(summary.first_answer_at, summary.last_answer_at)}
        hint="Бірінші жауаптан соңғы жауапқа дейін." note={<span>{formatNumber(summary.questions)} сұрақ</span>} />
    </div>

    <Card title="Сұрақтар" hint="Әр сұраққа қалай жауап берілді. Жасыл — дұрыс нұсқа."
      actions={(
        <div className={styles.chips} role="group" aria-label="Сұрақтар реті">
          <button type="button" className={styles.chip} aria-pressed={order === "game"} onClick={() => setOrder("game")}>Ойын реті</button>
          <button type="button" className={styles.chip} aria-pressed={order === "hardest"} onClick={() => setOrder("hardest")}>Алдымен қиындары</button>
        </div>
      )}>
      {!questions.length ? <Empty>Бұл ойында сұрақ жоқ.</Empty> : (
        <div className={styles.tableWrap}>
          <table className={styles.table} style={{ minWidth: 760 }}>
            <thead><tr>
              <th className={styles.num}>№</th><th>Сұрақ</th><th className={styles.num}>Дәлдік</th>
              <th className={styles.num}>Медиана</th><th className={styles.num}>Уақыт бітті / кеш</th><th>Не таңдады</th>
            </tr></thead>
            <tbody>
              {questions.map((question) => (
                <tr key={question.question_id} data-hard={question.accuracy !== null && question.accuracy < 0.4 ? "true" : undefined}>
                  <td className={styles.num}>{question.position + 1}</td>
                  <td>
                    <div className={`${styles.cellMain} ${styles.taskText}`}><MathRender latex={question.question_text} /></div>
                    <div className={styles.cellSub}>{formatNumber(question.answers)} жауап · {question.time_limit_seconds} с</div>
                  </td>
                  <td className={styles.num}>
                    {question.accuracy === null ? <span className={styles.muted}>—</span>
                      : <ShareBar share={question.accuracy} label={formatPercent(question.accuracy)}
                        color={question.accuracy < 0.4 ? VIZ.secondary : VIZ.primary} />}
                  </td>
                  <td className={styles.num}>{seconds(question.median_time_seconds)}</td>
                  <td className={styles.num}>{formatNumber(question.timeouts)} / {formatNumber(question.late)}</td>
                  <td>
                    <div className={styles.badges}>
                      {question.choices.map((choice) => (
                        <span key={choice.id} className={styles.badge} data-tone={choice.correct ? "good" : undefined}
                          title={plainMath(choice.text)}>
                          {choice.id}: {formatNumber(choice.count)}
                        </span>
                      ))}
                      {question.other_answers.map((other) => (
                        <span key={other.answer} className={styles.badge} data-tone={other.correct ? "good" : undefined}>
                          {other.answer}: {formatNumber(other.count)}
                        </span>
                      ))}
                      {!question.choices.length && !question.other_answers.length && <span className={styles.muted}>—</span>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>

    <Card title="Ойыншылар"
      hint={`Тез басқан — жауаптарының кемінде ${Math.round(thresholds.guess_fast_share * 100)}%-ы ${fast} с-тан тез. Кеш — уақыт шегінен кейін келген жауап.`}
      actions={(
        <div className={styles.chips} role="group" aria-label="Ойыншылар сүзгісі">
          <button type="button" className={styles.chip} aria-pressed={playerFilter === "all"} onClick={() => setPlayerFilter("all")}>
            Барлығы <b>{formatNumber(data.players.length)}</b>
          </button>
          <button type="button" className={styles.chip} aria-pressed={playerFilter === "flagged"} onClick={() => setPlayerFilter("flagged")}>
            Назар аудару керек <b>{formatNumber(flagged.length)}</b>
          </button>
        </div>
      )}>
      {!players.length ? <Empty>{playerFilter === "flagged" ? "Назар аударатын ойыншы жоқ." : "Ойынға ешкім қосылмаған."}</Empty> : (
        <div className={styles.tableWrap}>
          <table className={styles.table} style={{ minWidth: 820 }}>
            <thead><tr>
              <th className={styles.num}>Орын</th><th>Ойыншы</th><th className={styles.num}>Ұпай</th>
              <th className={styles.num}>Дұрыс</th><th className={styles.num}>Дәлдік</th><th className={styles.num}>Медиана</th>
              <th className={styles.num}>Тез / кеш / бітті</th><th className={styles.num}>Ұзақтығы</th><th>Белгілер</th>
            </tr></thead>
            <tbody>
              {players.map((player) => (
                <tr key={player.participant_id}>
                  <td className={styles.num}>{player.rank}</td>
                  <td>
                    <div className={styles.cellMain}>{player.nickname}</div>
                    <div className={styles.cellSub}>
                      {player.user_id === null ? "қонақ" : player.email || player.account_nickname || `аккаунт #${player.user_id}`}
                    </div>
                  </td>
                  <td className={styles.num}>{formatNumber(player.score)}</td>
                  <td className={styles.num}>{formatNumber(player.correct)} / {formatNumber(player.answers)}</td>
                  <td className={styles.num}>{formatPercent(player.accuracy)}</td>
                  <td className={styles.num}>{seconds(player.median_time_seconds)}</td>
                  <td className={styles.num}>{formatNumber(player.fast_answers)} / {formatNumber(player.late)} / {formatNumber(player.timeouts)}</td>
                  <td className={styles.num}>{minutes(player.duration_seconds)}</td>
                  <td>
                    <div className={styles.badges}>
                      {player.guessing && <span className={styles.badge} data-tone="warn">Тез басқан</span>}
                      {!player.is_finished && <span className={styles.badge} data-tone="bad">Аяқтамады</span>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  </>;
}
