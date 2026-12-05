-- ============================================================================
-- 0026 — Fold punctuation in `normalize_search` the way the JS normalizer does.
--
-- `normalizeSearchText` keeps letters and digits and turns every other run into
-- one space, so «پژو ۲۰۶», "پژو ۲۰۶" and پژو ۲۰۶ are the same query. The SQL
-- function listed only a handful of marks, so guillemets, quotes, `%`, `#`,
-- `@`, `&`, math signs and the Arabic decimal separator survived on the hosted
-- side while fixture search dropped them.
--
-- One `translate` folds the letters, both digit scripts and drops harakat/
-- tatweel; one regex folds everything else (punctuation, symbols, zero-width
-- marks and whitespace) to a single space. `tests/search-normalization.test.ts`
-- compares this against `normalizeSearchText` so the two cannot drift.
--
-- The stored `*_search` copy is generated from this function, so new writes
-- are covered. Rows already written keep their old copy until they are next
-- updated: the function is immutable and nothing is rewritten here.
-- ============================================================================

create or replace function public.normalize_search(input text)
returns text
language sql
immutable
set search_path = pg_temp
as $fn$
  select nullif(
    btrim(
      regexp_replace(
        translate(
          lower(coalesce(input, '')),
          -- Arabic → Persian letters and both digit scripts → ASCII, then
          -- harakat, superscript alef and tatweel are dropped by the short target.
          'يىئكةۀأإآٱؤ۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩' || E'\u064b\u064c\u064d\u064e\u064f\u0650\u0651\u0652\u0670\u0640',
          'یییکههااااو01234567890123456789'
        ),
        -- Mirrors [^\p{L}\p{N}]+ in the JS normalizer, plus runs of whitespace.
        E'[[:space:]\u200b\u200c\u200d\u200e\u200f\u2060\ufeff،؛«»“”‘’–—…٫٬٪`#@+=%&*^~$\\\\\\[\\]{}<>/|_.,:;!?()''"-]+',
        ' ',
        'g'
      ),
      ' '
    ),
    ''
  );
$fn$;

comment on function public.normalize_search(text) is
  'Search folding shared by every predicate: Persian/Arabic letter forms, digits, diacritics, punctuation and ZWNJ (0023, punctuation parity in 0026).';
