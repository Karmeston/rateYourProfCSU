import { useEffect, useState } from 'react';

const githubProjectUrl = 'https://github.com/Karmeston/rateYourProfCSU';
const feedbackEmail = 'karmeston@gmail.com';

const issueTemplates = [
  {
    title: '课程缺失 / 信息纠错',
    description: '缺课、课号或开课学院有误、培养方案对不上',
    labels: 'feedback,course-data',
    prefix: '[课程反馈] ',
    body: [
      '课程名称：',
      '课程代码（选填）：',
      '所属学院与专业：',
      '问题描述与依据（如教务方案版本）：',
    ].join('\n'),
  },
  {
    title: '往年试题 / 资料反馈',
    description: '附件无法打开、资料有误或需要移除',
    labels: 'feedback,materials',
    prefix: '[资料反馈] ',
    body: ['课程名称或链接：', '问题描述：'].join('\n'),
  },
  {
    title: '功能建议 / Bug 反馈',
    description: '页面异常、体验问题或新功能建议',
    labels: 'feedback,site',
    prefix: '[站点反馈] ',
    body: ['问题或建议：', '复现步骤 / 设备环境（选填）：'].join('\n'),
  },
] as const;

function issueHref(item: (typeof issueTemplates)[number]) {
  const params = new URLSearchParams({
    labels: item.labels,
    title: item.prefix,
    body: item.body,
  });
  return `${githubProjectUrl}/issues/new?${params}`;
}

function mailtoHref() {
  const params = new URLSearchParams({
    subject: '[rateMyProfCSU反馈] ',
    body: [
      '问题类型（课程纠错 / 资料反馈 / Bug 或建议）：',
      '课程名称与代码（如涉及）：',
      '所属学院与专业（选填）：',
      '具体说明：',
    ].join('\n'),
  });
  return `mailto:${feedbackEmail}?${params.toString().replace(/\+/g, '%20')}`;
}

export function Guide() {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  async function copyEmail() {
    try {
      await navigator.clipboard.writeText(feedbackEmail);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div className="guide-page feedback-page">
      <h1>反馈</h1>
      <p className="feedback-intro">
        课程缺失、信息有误、资料问题或功能建议，欢迎通过 GitHub Issue 或邮件反馈。按下方模板填写，便于快速核对与处理。
      </p>
      <section className="feedback-section" aria-labelledby="issue-feedback-heading">
        <h2 id="issue-feedback-heading">GitHub Issue（推荐）</h2>
        <div className="feedback-cards">
          {issueTemplates.map((item) => (
            <a
              key={item.title}
              className="feedback-card"
              href={issueHref(item)}
              target="_blank"
              rel="noopener noreferrer"
            >
              <strong>{item.title} ↗</strong>
              <span>{item.description}</span>
            </a>
          ))}
        </div>
      </section>
      <section className="feedback-section" aria-labelledby="email-feedback-heading">
        <h2 id="email-feedback-heading">邮件反馈（无需 GitHub 账号）</h2>
        <p className="fine-print">
          请保留默认邮件主题前缀 <code>[rateMyProfCSU反馈]</code>，方便自动归类与及时回复。
        </p>
        <div className="feedback-email-actions">
          <a className="primary-button" href={mailtoHref()}>
            发送反馈邮件
          </a>
          <button type="button" className="secondary-button" onClick={() => void copyEmail()}>
            {copied ? '已复制邮箱' : `复制 ${feedbackEmail}`}
          </button>
        </div>
      </section>
      <section className="guide-feedback" aria-labelledby="project-links-heading">
        <h2 id="project-links-heading">关于项目</h2>
        <p>
          评价与上传资料均匿名，提交后可在原浏览器修改或撤回；开源仓库：{' '}
          <a href={githubProjectUrl} target="_blank" rel="noopener noreferrer">
            Karmeston/rateYourProfCSU ↗
          </a>
        </p>
      </section>
    </div>
  );
}
