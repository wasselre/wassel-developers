export function preferenceReviewLines(changes: Record<string, unknown>, ar: boolean): string[] {
    const labels: Record<string, [
        string,
        string
    ]> = { preferred_unit_type: ['Unit type', 'نوع الوحدة'], budget: ['Budget', 'الميزانية'], preferred_area: ['Area', 'المساحة'], preferred_bedrooms: ['Bedrooms', 'غرف النوم'], purchase_objective: ['Purpose', 'هدف الشراء'], preferred_readiness: ['Readiness', 'الجاهزية'], preferred_amenities: ['Features', 'المزايا'], main_project_id: ['Main project interest', 'المشروع الرئيسي'] };
    return Object.entries(changes).flatMap(([key, value]) => {
        const label = labels[key];
        if (!label)
            return [];
        let display = '';
        if (key === 'main_project_id')
            display = ar ? 'تغيير مشروع — راجعه في سجل العميل' : 'Project change — confirm in client record';
        else if (typeof value === 'number' || typeof value === 'string')
            display = String(value);
        else if (Array.isArray(value))
            display = value.filter(v => typeof v === 'string' || typeof v === 'number').join('، ');
        else if (value && typeof value === 'object') {
            const range = value as {
                min?: unknown;
                max?: unknown;
            };
            display = [range.min, range.max].filter(v => typeof v === 'string' || typeof v === 'number').map(String).join(' – ');
        }
        return [label[ar ? 1 : 0] + ': ' + (display || (ar ? 'تحتاج مراجعة' : 'Needs review'))];
    });
}
