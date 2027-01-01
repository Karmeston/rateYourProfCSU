import './styles/feedback.css';
import { useEffect, useRef, useState } from 'react';
import { SubmissionError, send } from './visitor';
import { randomUuid } from './compat';

const githubIssuesUrl = 'https://github.com/Karmeston/rateYourProfCSU/issues';
const feedbackEmail = 'karmeston@gmail.com';

export default function Feedback() {
  const [target, setTarget] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const request = useRef(randomUuid());
  const lock = useRef(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  function edited() {
    request.current = randomUuid();
    setError('');
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const trimmedBody = body.trim();
    if (lock.current || !trimmedBody) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const trimmedTarget = target.trim();
      await send('/api/feedback', 'POST', {
        id: request.current,
        ...(trimmedTarget ? { target: trimmedTarget } : {}),
        body: trimmedBody,
      });
      setSent(true);
    } catch (cause) {
      setError(
        cause instanceof SubmissionError
          ? cause.message
          : '提交失败，请原样重试或改用下方联系方式。',
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function resetForm() {
    request.current = randomUuid();
    setTarget('');
    setBody('');
    setError('');
    setSent(false);
  }

  async function copyEmail() {
    try {
      await navigator.clipboard.writeText(feedbackEmail);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="feedback-page">
      <h1>反馈</h1>
      <p className="feedback-intro">
        课程缺失、信息有误、资料问题或站点建议，可直接在下方提交（直达维护后台），也可通过 GitHub 或邮件联系。
      </p>

      <section className="feedback-section" aria-labelledby="site-feedback-heading">
        <h2 id="site-feedback-heading">站内反馈</h2>
        {sent ? (
          <div className="feedback-done" role="status">
            <p>反馈已收到，维护者会在后台查看。</p>
            <button type="button" className="secondary-button" onClick={resetForm}>
              继续提交
            </button>
          </div>
        ) : (
          <form className="feedback-form" onSubmit={(event) => void submit(event)}>
            <label>
              相关课程或页面（选填）
              <input
                type="text"
                maxLength={120}
                disabled={busy}
                value={target}
                onChange={(event) => {
                  setTarget(event.target.value);
                  edited();
                }}
                placeholder="例如：课程名称、课号或页面位置"
              />
            </label>
            <label>
              反馈内容
              <textarea
                required
                rows={4}
                maxLength={2000}
                disabled={busy}
                value={body}
                onChange={(event) => {
                  setBody(event.target.value);
                  edited();
                }}
                placeholder="请说明发现的问题或建议…"
              />
            </label>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <div className="feedback-form-actions">
              <button
                type="submit"
                className="primary-button"
                disabled={busy || !body.trim()}
              >
                {busy ? '正在提交…' : '提交反馈'}
              </button>
            </div>
          </form>
        )}
      </section>

      <section className="feedback-channels" aria-labelledby="other-channels-heading">
        <h2 id="other-channels-heading">其他方式</h2>
        <ul className="feedback-links">
          <li>
            <span>GitHub：</span>
            <a href={githubIssuesUrl} target="_blank" rel="noopener noreferrer">
              github.com/Karmeston/rateYourProfCSU/issues ↗
            </a>
          </li>
          <li>
            <span>邮箱：</span>
            <a href={`mailto:${feedbackEmail}`}>{feedbackEmail}</a>
            <button type="button" className="text-button" onClick={() => void copyEmail()}>
              {copied ? '已复制' : '复制'}
            </button>
          </li>
        </ul>
      </section>
    </div>
  );
}
