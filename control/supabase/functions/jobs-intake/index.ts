import { createClient } from 'npm:@supabase/supabase-js@2.103.3';
import { InputError, readLimitedBody, validateApplicant, validateFields, validateFiles } from './validation.mjs';
import { keyBelongsTo, projectOriginFor } from '../_shared/projectOrigin.ts';
const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const digest = async (value: ArrayBuffer | string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', typeof value === 'string' ? new TextEncoder().encode(value) : value)), byte => byte.toString(16).padStart(2, '0')).join('');
const canonical = (value: any): string => value && typeof value === 'object' ? (Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']' : '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}') : JSON.stringify(value);
Deno.serve(async (request) => {
    const url = Deno.env.get('SUPABASE_URL') || '';
    const ref = Deno.env.get('FLEET_CONTROL_REF') || '';
    if (!/^[a-z0-9]{20}$/.test(ref) || url !== projectOriginFor(ref, Deno.env.get('APP_DATA_ORIGIN') || '') || !keyBelongsTo(ref, Deno.env.get('APP_DATA_ORIGIN') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''))
        return reply(503, { error: 'unavailable' });
    const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '', { auth: { persistSession: false }, global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(20000) }) } });
    let id: string | undefined, lease: string | undefined;
    const uploaded: string[] = [];
    try {
        const secret = request.headers.get('x-hq-secret') || '';
        if (!secret || secret.length > 500)
            return reply(401, { error: 'unauthorized' });
        const auth = await db.rpc('hq_jobs_gateway_auth', { p_secret: secret });
        if (auth.error || auth.data !== true)
            return reply(401, { error: 'unauthorized' });
        const requestUrl = new URL(request.url);
        if (request.method === 'GET') {
            const slug = requestUrl.searchParams.get('slug');
            let query = db.from('hq_jobs').select('id,slug,title_ar,title_en,body_ar,body_en,fields,status,version,published_at,updated_at').in('status', ['published', 'closed']).not('published_at', 'is', null);
            if (slug)
                query = query.eq('slug', slug);
            else
                query = query.eq('status', 'published');
            const result = await query.order('published_at', { ascending: false }).limit(100);
            if (result.error)
                throw result.error;
            if (slug && !result.data?.length)
                return reply(404, { error: 'job_not_found' });
            return reply(200, slug ? { job: result.data[0] } : { jobs: result.data.map(j => ({ slug: j.slug, title_ar: j.title_ar, title_en: j.title_en, body_ar: j.body_ar.slice(0, 240), body_en: j.body_en.slice(0, 240) })) });
        }
        if (request.method !== 'POST')
            return reply(405, { error: 'method_not_allowed' });
        const blob = await readLimitedBody(request);
        const form = await new Response(blob, { headers: { 'Content-Type': request.headers.get('content-type') || '' } }).formData();
        const raw = form.get('data');
        if (typeof raw !== 'string' || raw.length > 80000)
            throw new InputError('application');
        const data = JSON.parse(raw);
        id = typeof data.idempotency_key === 'string' ? data.idempotency_key.toLowerCase() : undefined;
        if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id || '') || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(data.slug || '') || !Number.isInteger(data.job_version))
            throw new InputError('application');
        const clientHash = request.headers.get('x-client-hash') || '';
        if (!/^[a-f0-9]{64}$/.test(clientHash))
            throw new InputError('application');
        const entries = Array.from(form.entries()).filter(([key]) => key !== 'data') as [
            string,
            File
        ][];
        if (entries.length > 3 || entries.some(([, file]) => !(file instanceof File)))
            throw new InputError('files');
        const fingerprints = await Promise.all(entries.map(async ([field, file]) => ({ field, name: file.name, type: file.type, hash: await digest(await file.arrayBuffer()) })));
        const fingerprint = await digest(canonical({ data, files: fingerprints.sort((a, b) => a.field.localeCompare(b.field)) }));
        const begin = await db.rpc('hq_job_intake_begin', { p_id: id, p_slug: data.slug, p_client_hash: clientHash, p_fingerprint: fingerprint, p_version: data.job_version });
        if (begin.error)
            throw begin.error;
        if (begin.data.receipt)
            return reply(200, { ok: true, receipt: begin.data.receipt });
        lease = begin.data.lease_id;
        const fields = validateFields(begin.data.job.fields);
        const applicant = validateApplicant(data, fields);
        const files = await validateFiles(entries, fields);
        const metadata = [];
        for (const file of files) {
            const path = `${id}/${lease}/${file.field_id}.${file.extension}`;
            const result = await db.storage.from('hq-applications').upload(path, file.file, { contentType: file.mime, upsert: false, cacheControl: '0' });
            if (result.error)
                throw result.error;
            uploaded.push(path);
            metadata.push({ field_id: file.field_id, name: file.name, path, mime: file.mime, size: file.size });
        }
        const finish = await db.rpc('hq_job_intake_finish', { p_id: id, p_lease: lease, p_application: { ...applicant, job_version: data.job_version }, p_files: metadata });
        if (finish.error)
            throw finish.error;
        return reply(200, { ok: true, receipt: finish.data.receipt });
    }
    catch (error: any) {
        // A timeout may follow an active or committed finish. The recovery RPC takes
        // finish's row lock, returns its receipt or invalidates the lease definitively.
        // Never delete files based on an independent, potentially stale read.
        if (id && lease) {
            try {
                const recovery = await db.rpc('hq_job_intake_abort', { p_id: id, p_lease: lease });
                if (!recovery.error && recovery.data?.receipt) {
                    return reply(200, { ok: true, receipt: recovery.data.receipt });
                }
                if (!recovery.error && recovery.data?.safe_to_clean === true && uploaded.length) {
                    await db.storage.from('hq-applications').remove(uploaded);
                }
            }
            catch { /* Preserve objects when recovery itself is uncertain. */ }
        }
        if (error instanceof InputError)
            return reply(400, { error: error.code, field: error.field });
        const known: Record<string, number> = { job_closed: 409, form_changed: 409, retry_conflict: 409, submission_busy: 409, rate_limited: 429 };
        if (Object.hasOwn(known, error?.message))
            return reply(known[error.message], { error: error.message });
        return reply(503, { error: 'unavailable' });
    }
});
