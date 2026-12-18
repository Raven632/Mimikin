import { useMemo, useState } from 'react';
import SearchBox from './SearchBox';
import { Group } from './FindFilters';
import { TagGroupHead } from './TagGroups';
import { groupEntries, useOpenCats } from '../tagGroups';
import { IconCheck, IconTag } from './icons';

// Набор «Фильтров» Библиотеки — те же группы, что у «Найти» (FindFilters.jsx): компьютер показывает их окошком под кнопкой, телефон —
// шторкой. Списков-«выпадашек» внутри нет: на телефоне такой список ложился поверх шторки и закрывал её. Жанров под сотню, поэтому они
// идут по разделам тегов (как «Теги» в «Найти»), с поиском; язык и подборки — чипами.
// value — { tag, lang, list }, пустое значение — «все». genres — [{ name, count, cat }]; langs — [{ code, label, count }]

// Жанр: поле поиска и список по разделам внутри самого окошка. Выбранный стоит сверху вне разделов; ещё раз по нему — снять
const GenreGroup = ({ t, genres, value, onChange }) => {
  const [query, setQuery] = useState('');
  const [openCats, toggleCat] = useOpenCats('library');
  const q = query.trim().toLowerCase();
  const entries = useMemo(() => {
    const list = q ? genres.filter((g) => g.name.toLowerCase().includes(q)) : genres;
    return groupEntries(list, {
      catOf: (g) => g.cat, open: openCats, query: q, pinned: (g) => g.name === value.tag,
      // Без словаря разделов (он ещё не пришёл) groupEntries всё равно разложит по «Прочее»: тогда плоский список надёжнее
      min: genres.some((g) => g.cat) ? undefined : Infinity,
    });
  }, [genres, q, openCats, value.tag]);
  return (
    <fieldset className="find-fgroup lib-genre">
      <legend>{t.list_genre}</legend>
      <div className="tag-panel-head lib-genre-search">
        <SearchBox value={query} onChange={setQuery} placeholder={t.genre_search} clearLabel={t.search_clear} maxLength={60} />
      </div>
      <div className="tag-list lib-genre-list" role="group" aria-label={t.list_genre}>
        {entries.map((e) => {
          if (e.head) return <TagGroupHead key={`cat-${e.head.cat}`} head={e.head} name={t.tag_cats[e.head.cat]} onToggle={(cat) => toggleCat(cat)} />;
          const g = e.item;
          const on = g.name === value.tag;
          return (
            <div key={g.name} className={`tag-row${on ? ' on' : ''}`}>
              <button type="button" className="tag-row-main" aria-pressed={on} onClick={() => onChange({ ...value, tag: on ? '' : g.name })}>
                <span className="tag-row-mark" aria-hidden="true">{on && <IconCheck />}</span>
                <span className="tag-row-name">{g.name}{e.quiet && <span className="tgrp-cat">{t.tag_cats[e.cat]}</span>}</span>
                <span className="tag-row-n">{g.count.toLocaleString(t.lang_id)}</span>
              </button>
            </div>
          );
        })}
        {!entries.length && <p className="tag-none">{t.genre_none}</p>}
      </div>
    </fieldset>
  );
};

// Короткие группы первыми, длинный жанр последним: язык не прячется под сотней строк. «Что на картинках» — свой список тегов со своим окном (App.jsx): отсюда только открываем его. pics: { n, onClick }
export const LibFiltersBody = ({ t, genres, langs, lists, pics, value, onChange }) => (
  <>
    {langs.length > 1 && (
      <Group value={value} onChange={onChange}
        group={{ key: 'lang', label: t.list_lang, options: [{ value: '', label: t.all_langs }, ...langs.map((l) => ({ value: l.code, label: <>{l.label}<span className="lib-chip-n">{l.count}</span></> }))] }} />
    )}
    {lists.length > 0 && (
      <Group value={value} onChange={onChange}
        group={{ key: 'list', label: t.lists_label, options: [{ value: '', label: t.lists_all }, ...lists.map((x) => ({ value: x, label: x }))] }} />
    )}
    {pics && (
      <fieldset className="find-fgroup">
        <legend>{t.lib_pic_tags}</legend>
        <button type="button" className={`btn2 lib-fpics${pics.n > 0 ? ' set' : ''}`} onClick={pics.onClick}>
          <IconTag /><span>{t.gallery_tags}</span>{pics.n > 0 && <span className="tag-tool-n">{pics.n}</span>}
        </button>
      </fieldset>
    )}
    {genres.length > 0 && <GenreGroup t={t} genres={genres} value={value} onChange={onChange} />}
  </>
);
