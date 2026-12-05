import { openFindPane, setFind } from '../../doc/findState.ts';
export function SearchBox() {
  return (
    <input
      type="search"
      className="x-search"
      aria-label="Search document"
      placeholder="Search"
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          openFindPane();
          setFind({ query: e.currentTarget.value });
        }
      }}
    />
  );
}
