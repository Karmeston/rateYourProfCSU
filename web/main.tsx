import { Component, type ReactNode, useMemo, lazy, Suspense, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
import { Catalog } from './catalog';
import { Detail } from './detail';
import { parseRoute } from './routing';
import { EmptyState } from './ui';
import { recordPageView } from './traffic';
import { staticDirectoryEnabled } from './directory-data';

const Admin = lazy(() => import('./admin'));
const Feedback = lazy(() => import('./feedback'));

class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) {
    console.error('Page render error:', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="error-state">
        <h2>页面加载失败</h2>
        <p>请检查网络后刷新页面，或返回课程广场。</p>
        <button type="button" onClick={() => window.location.reload()}>刷新页面</button>
        <a href="#/">返回课程广场</a>
      </div>
    );
  }
}

function App() {
  const [hash, setHash] = useState(() => window.location.hash || '#/');
  const main = useRef<HTMLElement>(null);
  const searchRequested = useRef(false);
  const route = useMemo(() => parseRoute(hash), [hash]);
  const path = hash.split('?')[0];
  useEffect(() => {
    const current = parseRoute(window.location.hash);
    // Keep the static browsing path completely independent of Worker and D1 quotas.
    if (current.page !== 'catalog' || !staticDirectoryEnabled) recordPageView(current);
  }, [path]);
  useEffect(() => {
    const changed = () => setHash(window.location.hash || '#/');
    const shortcut = (event: KeyboardEvent) => {
      if (
        event.key !== '/' ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        document.querySelector('dialog[open]')
      )
        return;
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable || target?.closest('input, textarea, select')) return;
      event.preventDefault();
      const search = document.getElementById('course-search');
      if (search) search.focus();
      else {
        searchRequested.current = true;
        window.location.hash = '#/courses';
      }
    };
    window.addEventListener('hashchange', changed);
    window.addEventListener('keydown', shortcut);
    return () => {
      window.removeEventListener('hashchange', changed);
      window.removeEventListener('keydown', shortcut);
    };
  }, []);
  useEffect(() => {
    main.current?.focus();
    window.scrollTo(0, 0);
    if (searchRequested.current) {
      document.getElementById('course-search')?.focus();
      searchRequested.current = false;
    }
  }, [path]);
  useEffect(() => {
    if (route.page !== 'detail')
      document.title = `${route.page === 'admin' ? '管理后台' : route.page === 'feedback' ? '反馈' : '课程广场'} · rateMyProfCSU`;
  }, [route.page]);
  const active = route.page === 'detail' ? 'catalog' : route.page;
  return (
    <>
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          main.current?.focus();
        }}
      >
        跳到主要内容
      </a>
      <header className="site-header">
        <div className="header-inner">
          <a className="brand" href="#/" aria-label="rateMyProfCSU 首页">
            <span className="brand-mark" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </span>
            <span>
              rateMyProf<span className="brand-csu">CSU</span>
              <small>中南大学课程评价</small>
            </span>
          </a>
          <nav className="primary-nav" aria-label="主导航">
            <a href="#/" aria-current={active === 'catalog' ? 'page' : undefined}>
              课程广场
            </a>
            <a href="#/feedback" aria-current={active === 'feedback' ? 'page' : undefined}>
              反馈
            </a>
          </nav>
        </div>
      </header>
      <main id="main-content" ref={main} tabIndex={-1}>
        <PageBoundary key={route.page}>
          <Suspense fallback={<p role="status">正在加载页面…</p>}>
            {route.page === 'admin' ? (
              <Admin />
            ) : route.page === 'catalog' ? (
              <Catalog route={route} />
            ) : route.page === 'detail' ? (
              <Detail key={route.id} id={route.id} from={route.from} />
            ) : route.page === 'feedback' ? (
              <Feedback />
            ) : (
              <EmptyState
                title="这个页面暂时找不到"
                action={
                  <a className="primary-button" href="#/">
                    返回课程广场
                  </a>
                }
              >
                链接可能有误，回到课程广场继续探索。
              </EmptyState>
            )}
          </Suspense>
        </PageBoundary>
      </main>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<PageBoundary><App /></PageBoundary>);
