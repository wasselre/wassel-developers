-- Invoker RPCs need these table privileges; the restrictive account boundary
-- and administrator row policies still govern every insert and update.
GRANT INSERT, UPDATE ON TABLE public.file_document_types TO authenticated;
NOTIFY pgrst, 'reload schema';
