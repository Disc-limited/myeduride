import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/gate/openapi.json
 * Public OpenAPI 3.1.0 specification for the MyEduRide External Gate Management API.
 * Importable directly into Postman, Insomnia, Swagger UI, or SDK generators.
 */
export async function GET(request: NextRequest) {
    const origin =
        process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ||
        request.nextUrl.origin ||
        'https://myeduride.com';

    const spec = {
        openapi: '3.1.0',
        info: {
            title: 'MyEduRide External Gate Management API',
            version: '1.0.0',
            description:
                'Scoped REST API & Webhook platform enabling school ERPs, biometric turnstiles, RFID/QR scanners, and estate portals to integrate with MyEduRide Gate Management. API keys are issued exclusively by MyEduRide Super Admins and are strictly scoped to a single school. Live gate scan/accept operations deduct 0.5 Gate Credit Units from the school Gate Credit balance (test keys do not deduct credits).',
            contact: {
                name: 'MyEduRide Platform Engineering',
                url: `${origin}/docs/gate-api`,
            },
        },
        servers: [
            {
                url: `${origin}/api/v1/gate`,
                description: 'Production Gate API v1',
            },
        ],
        security: [{ BearerAuth: [] }, { ApiKeyHeader: [] }],
        components: {
            securitySchemes: {
                BearerAuth: {
                    type: 'http',
                    scheme: 'bearer',
                    bearerFormat: 'mrd_live_<key>',
                    description: 'Pass your Super Admin-issued Gate API key as `Authorization: Bearer mrd_live_...`',
                },
                ApiKeyHeader: {
                    type: 'apiKey',
                    in: 'header',
                    name: 'X-API-Key',
                    description: 'Alternative header for hardware/IoT clients: `X-API-Key: mrd_live_...`',
                },
            },
            schemas: {
                ErrorResponse: {
                    type: 'object',
                    properties: {
                        ok: { type: 'boolean', example: false },
                        error: { type: 'string', example: 'Insufficient scope. Required: gate:scan' },
                        code: { type: 'string', example: 'INSUFFICIENT_SCOPE' },
                        meta: {
                            type: 'object',
                            properties: {
                                request_id: { type: 'string' },
                                timestamp: { type: 'string', format: 'date-time' },
                            },
                        },
                    },
                },
                ScanRequest: {
                    type: 'object',
                    required: ['qr_code'],
                    properties: {
                        qr_code: {
                            type: 'string',
                            description: 'Raw QR/RFID/barcode payload, student UUID, admission number, or staff ID.',
                            example: 'STU-2026-0041',
                        },
                        action: {
                            type: 'string',
                            enum: ['arrival', 'departure', 'auto'],
                            default: 'auto',
                            description: 'Optional gate action override. Defaults to auto-detection.',
                        },
                        device_id: {
                            type: 'string',
                            description: 'Optional hardware/kiosk identifier for audit logs.',
                            example: 'TURNSTILE-NORTH-01',
                        },
                    },
                },
                AcceptRequest: {
                    type: 'object',
                    required: ['entity_type', 'entity_id', 'action'],
                    properties: {
                        entity_type: {
                            type: 'string',
                            enum: ['student', 'staff'],
                        },
                        entity_id: {
                            type: 'string',
                            format: 'uuid',
                        },
                        action: {
                            type: 'string',
                            enum: ['arrival', 'departure'],
                        },
                        method: {
                            type: 'string',
                            enum: ['qr', 'rfid', 'biometric', 'manual', 'external_api'],
                            default: 'external_api',
                        },
                        gate_name: {
                            type: 'string',
                            example: 'Main North Gate',
                        },
                        device_id: {
                            type: 'string',
                            example: 'TURNSTILE-NORTH-01',
                        },
                        pickup_person_name: {
                            type: 'string',
                            description: 'Optional parent/escort name when logging student departure.',
                        },
                        pickup_person_id: {
                            type: 'string',
                            format: 'uuid',
                            description: 'Optional authorized parent/escort user ID.',
                        },
                        notes: {
                            type: 'string',
                        },
                    },
                },
                VisitorCreateRequest: {
                    type: 'object',
                    required: ['visitor_name', 'purpose'],
                    properties: {
                        visitor_name: { type: 'string', example: 'Chinedu Okafor' },
                        phone: { type: 'string', example: '+2348012345678' },
                        purpose: { type: 'string', example: 'Facility Maintenance' },
                        host_name: { type: 'string', example: 'Principal Office' },
                        vehicle_plate: { type: 'string', example: 'ABC-123XY' },
                        id_type: { type: 'string', example: 'NIN' },
                        id_number: { type: 'string', example: '12345678901' },
                        notes: { type: 'string' },
                    },
                },
            },
        },
        paths: {
            '/status': {
                get: {
                    summary: 'Get school gate status & Gate Credit balance',
                    description: 'Requires scope `gate:status:read`. Returns school info, whether the gate is open for the current day, and remaining Gate Credit Units (never exposes cash wallet balances).',
                    tags: ['Gate Operations'],
                    responses: {
                        '200': { description: 'Gate status and remaining Gate Credit Units' },
                        '401': { description: 'Invalid or missing API key' },
                        '403': { description: 'Insufficient scope' },
                    },
                },
            },
            '/scan': {
                post: {
                    summary: 'Validate a student or staff QR/ID badge',
                    description: 'Requires scope `gate:scan`. Resolves the student or staff member within the key school, validates gate day rules and duplicate-scan constraints, checks Gate Credit eligibility, and returns verification details (including photo URLs and authorized pickup contacts). Does NOT deduct credits yet.',
                    tags: ['Gate Operations'],
                    requestBody: {
                        required: true,
                        content: {
                            'application/json': {
                                schema: { $ref: '#/components/schemas/ScanRequest' },
                            },
                        },
                    },
                    responses: {
                        '200': { description: 'Resolved entity and gate eligibility details' },
                        '402': { description: 'Insufficient Gate Credit Units' },
                        '404': { description: 'Badge/QR code not found in this school' },
                    },
                },
            },
            '/accept': {
                post: {
                    summary: 'Commit a gate check-in or check-out',
                    description: 'Requires scope `gate:scan`. Commits student or staff arrival/departure, deducts 0.5 Gate Credit Unit (for live keys), writes `gate_activity_logs`, triggers parent notifications for students, and dispatches HMAC-SHA256 webhooks.',
                    tags: ['Gate Operations'],
                    requestBody: {
                        required: true,
                        content: {
                            'application/json': {
                                schema: { $ref: '#/components/schemas/AcceptRequest' },
                            },
                        },
                    },
                    responses: {
                        '200': { description: 'Gate event recorded successfully' },
                        '402': { description: 'Insufficient Gate Credit Units' },
                        '409': { description: 'Duplicate or invalid gate transition' },
                    },
                },
            },
            '/activity-logs': {
                get: {
                    summary: 'Query gate activity logs',
                    description: 'Requires scope `gate:logs:read`. Returns paginated gate activity logs for the scoped school.',
                    tags: ['Logs & Roster'],
                    parameters: [
                        { name: 'date', in: 'query', schema: { type: 'string', format: 'date' }, description: 'Filter by YYYY-MM-DD' },
                        { name: 'event_type', in: 'query', schema: { type: 'string' }, description: 'e.g. student_arrival, student_departure, staff_arrival, visitor_entry' },
                        { name: 'limit', in: 'query', schema: { type: 'integer', default: 50, maximum: 200 } },
                        { name: 'offset', in: 'query', schema: { type: 'integer', default: 0 } },
                    ],
                    responses: {
                        '200': { description: 'Paginated list of gate activity logs' },
                    },
                },
            },
            '/visitors': {
                get: {
                    summary: 'List school visitors',
                    description: 'Requires scope `gate:visitors:read`.',
                    tags: ['Visitors'],
                    parameters: [
                        { name: 'status', in: 'query', schema: { type: 'string', enum: ['checked_in', 'checked_out', 'all'] } },
                        { name: 'date', in: 'query', schema: { type: 'string', format: 'date' } },
                        { name: 'limit', in: 'query', schema: { type: 'integer', default: 50, maximum: 200 } },
                    ],
                    responses: {
                        '200': { description: 'List of visitors' },
                    },
                },
                post: {
                    summary: 'Register a visitor entry',
                    description: 'Requires scope `gate:visitors:write`. Logs visitor arrival and emits `gate.visitor.arrived` webhook.',
                    tags: ['Visitors'],
                    requestBody: {
                        required: true,
                        content: {
                            'application/json': {
                                schema: { $ref: '#/components/schemas/VisitorCreateRequest' },
                            },
                        },
                    },
                    responses: {
                        '201': { description: 'Visitor checked in' },
                    },
                },
            },
            '/visitors/{id}/checkout': {
                patch: {
                    summary: 'Check out a visitor',
                    description: 'Requires scope `gate:visitors:write`. Marks visitor as checked out and emits `gate.visitor.departed` webhook.',
                    tags: ['Visitors'],
                    parameters: [
                        { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
                    ],
                    responses: {
                        '200': { description: 'Visitor checked out' },
                        '404': { description: 'Visitor not found in this school' },
                    },
                },
            },
            '/roster/students': {
                get: {
                    summary: 'List school students',
                    description: 'Requires scope `gate:roster:read`. Paginated student directory for syncing local turnstiles or ERP systems.',
                    tags: ['Logs & Roster'],
                    parameters: [
                        { name: 'search', in: 'query', schema: { type: 'string' } },
                        { name: 'limit', in: 'query', schema: { type: 'integer', default: 50, maximum: 200 } },
                        { name: 'offset', in: 'query', schema: { type: 'integer', default: 0 } },
                    ],
                    responses: {
                        '200': { description: 'Paginated student roster' },
                    },
                },
            },
            '/roster/sync': {
                post: {
                    summary: 'Sync / upsert external ERP students into MyEduRide',
                    description: 'Requires scope `gate:roster:write`. Batch upserts up to 500 students (including external IDs, QR/ID card tokens, class names, and guardian contacts) so external ERP ID cards scan directly at MyEduRide gates.',
                    tags: ['Logs & Roster'],
                    responses: {
                        '200': { description: 'Sync summary and ID mappings' },
                    },
                },
            },
            '/roster/staff': {
                get: {
                    summary: 'List school staff',
                    description: 'Requires scope `gate:roster:read`. Paginated staff directory.',
                    tags: ['Logs & Roster'],
                    parameters: [
                        { name: 'search', in: 'query', schema: { type: 'string' } },
                        { name: 'limit', in: 'query', schema: { type: 'integer', default: 50, maximum: 200 } },
                        { name: 'offset', in: 'query', schema: { type: 'integer', default: 0 } },
                    ],
                    responses: {
                        '200': { description: 'Paginated staff roster' },
                    },
                },
            },
            '/webhooks/test': {
                post: {
                    summary: 'Send a signed test webhook',
                    description: 'Requires scope `gate:webhooks:manage`. Sends a signed `gate.webhook.test` payload to the webhook URL configured on this API key.',
                    tags: ['Webhooks'],
                    responses: {
                        '200': { description: 'Webhook delivery result' },
                        '400': { description: 'No webhook_url configured for this key' },
                    },
                },
            },
        },
        webhooks: {
            'gate.student.checked_in': { post: { summary: 'Student arrived at school gate' } },
            'gate.student.checked_out': { post: { summary: 'Student departed from school gate' } },
            'gate.staff.clocked_in': { post: { summary: 'Staff member clocked in at gate' } },
            'gate.staff.clocked_out': { post: { summary: 'Staff member clocked out at gate' } },
            'gate.visitor.arrived': { post: { summary: 'Visitor checked in at gate' } },
            'gate.visitor.departed': { post: { summary: 'Visitor checked out at gate' } },
            'gate.credits.low': { post: { summary: 'School Gate Credit Units dropped to 5 or fewer' } },
            'gate.webhook.test': { post: { summary: 'Test ping triggered from Super Admin or API' } },
        },
    };

    return NextResponse.json(spec, {
        status: 200,
        headers: {
            'Cache-Control': 'public, max-age=300',
            'Access-Control-Allow-Origin': '*',
        },
    });
}
