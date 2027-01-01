import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import { catalogHref, type CatalogRoute } from './routing';

export function CatalogSearch({ route }: { route: CatalogRoute }) {
  const [query, setQuery] = useState(route.q);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => setQuery(route.q), [route.q]);
  return (
    <form
      className="search"
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        window.location.hash = catalogHref(route, { q: query.trim(), offset: 0 });
      }}
    >
      <Icon name="search" size={22} />
      <input
        ref={input}
        id="course-search"
        type="search"
        maxLength={100}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        aria-label="搜索课程名称或代码"
        placeholder="搜索课程名称或代码"
      />
      {query ? (
        <button
          className="icon-button"
          type="button"
          aria-label="清空搜索输入"
          onClick={() => {
            setQuery('');
            input.current?.focus();
          }}
        >
          <Icon name="close" />
        </button>
      ) : (
        <kbd>/</kbd>
      )}
      <button className="primary-button" type="submit">
        搜索 <Icon name="arrow" size={17} />
      </button>
    </form>
  );
}
