-- Fresh generic configuration so manual uploads can satisfy the primary classification required by the existing form.
INSERT INTO public.file_vocabularies(dimension,value,label_ar,label_en,applies_to_kinds,sort,active)
VALUES ('primary_category','general_file','ملف عام','General file','{}',10,true)
ON CONFLICT (dimension,value) DO NOTHING;
NOTIFY pgrst, 'reload schema';
