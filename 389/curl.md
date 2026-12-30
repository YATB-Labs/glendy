## Read, with the limits and a request ID

```
$ curl -i -X GET http://localhost:3198/api/v1/brands -H 'X-Request-Id: verify-1' -H "Authorization: Bearer $KEY"
HTTP/1.1 200 OK
access-control-allow-origin: *
content-type: application/json
ratelimit-limit: 120
ratelimit-remaining: 119
ratelimit-reset: 57
x-request-id: verify-1

{
  "data": [
    {
      "id": "ad790202-e7c1-4f3c-9efb-0bd5a7ef874b",
      "name": "Olive Owner Studio",
      "role": "owner",
      "createdAt": "2026-12-30T18:41:44.000Z",
      "updatedAt": "2026-12-30T18:41:44.000Z"
    }
  ],
  "nextCursor": null,
  "hasMore": false
}
```

```
$ curl -i -X GET http://localhost:3198/api/v1/carousels -H "Authorization: Bearer $KEY"
HTTP/1.1 200 OK
access-control-allow-origin: *
content-type: application/json
ratelimit-limit: 120
ratelimit-remaining: 118
ratelimit-reset: 57
x-request-id: 59cf660a-43fc-455b-aede-be5d59cade72

{
  "data": [],
  "nextCursor": null,
  "hasMore": false
}
```

## Create, then retry with the same Idempotency-Key

```
$ curl -i -X POST http://localhost:3198/api/v1/carousels -H 'Content-Type: application/json' -H 'Idempotency-Key: verify-create-1' -d '{"title":"Made over HTTP"}' -H "Authorization: Bearer $KEY"
HTTP/1.1 201 Created
access-control-allow-origin: *
content-type: application/json
location: /api/v1/carousels/d2fb0b03-d826-86af-8501-6d2bce1d5507
ratelimit-limit: 120
ratelimit-remaining: 117
ratelimit-reset: 57
x-request-id: ea22cb44-3eaf-4d84-a824-700607dd5aa9

{
  "conversionId": "sc_d2fb0b03-d826-86af-8501-6d2bce1d5507",
  "carousel": {
    "id": "d2fb0b03-d826-86af-8501-6d2bce1d5507",
    "conversionId": "sc_d2fb0b03-d826-86af-8501-6d2bce1d5507",
    "brandId": "ad790202-e7c1-4f3c-9efb-0bd5a7ef874b",
    "status": "draft",
    "attempt": 1,
    "errorCode": null,
    "title": "Made over HTTP",
    "revision": 1,
    "model": null,
    "progress": null,
    "plannedDay": null,
    "videoProjectId": null,
    "createdAt": "2026-12-30T18:42:03.000Z",
    "updatedAt": "2026-12-30T18:42:03.000Z"
  },
  "url": "http://localhost:3198/carousels/sc_d2fb0b03-d826-86af-8501-6d2bce1d5507/d2fb0b03-d826-86af-8501-6d2bce1d5507"
}
```

```
$ curl -i -X POST http://localhost:3198/api/v1/carousels -H 'Content-Type: application/json' -H 'Idempotency-Key: verify-create-1' -d '{"title":"Made over HTTP"}' -H "Authorization: Bearer $KEY"
HTTP/1.1 201 Created
access-control-allow-origin: *
content-type: application/json
idempotency-replayed: true
location: /api/v1/carousels/d2fb0b03-d826-86af-8501-6d2bce1d5507
ratelimit-limit: 120
ratelimit-remaining: 116
ratelimit-reset: 57
x-request-id: d5ee1c74-4018-4969-8f8d-d27b45752ba0

{
  "conversionId": "sc_d2fb0b03-d826-86af-8501-6d2bce1d5507",
  "carousel": {
    "id": "d2fb0b03-d826-86af-8501-6d2bce1d5507",
    "conversionId": "sc_d2fb0b03-d826-86af-8501-6d2bce1d5507",
    "brandId": "ad790202-e7c1-4f3c-9efb-0bd5a7ef874b",
    "status": "draft",
    "attempt": 1,
    "errorCode": null,
    "title": "Made over HTTP",
    "revision": 1,
    "model": null,
    "progress": null,
    "plannedDay": null,
    "videoProjectId": null,
    "createdAt": "2026-12-30T18:42:03.000Z",
    "updatedAt": "2026-12-30T18:42:03.000Z"
  },
  "url": "http://localhost:3198/carousels/sc_d2fb0b03-d826-86af-8501-6d2bce1d5507/d2fb0b03-d826-86af-8501-6d2bce1d5507"
}
```

```
$ curl -i -X POST http://localhost:3198/api/v1/carousels -H 'Content-Type: application/json' -H 'Idempotency-Key: verify-create-1' -d '{"title":"Another"}' -H "Authorization: Bearer $KEY"
HTTP/1.1 422 Unprocessable Entity
access-control-allow-origin: *
content-type: application/problem+json
ratelimit-limit: 120
ratelimit-remaining: 115
ratelimit-reset: 57
x-request-id: f58c5e28-c256-4044-a601-c09b7376430d

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Idempotency key reused",
  "status": 422,
  "detail": "This Idempotency-Key was sent with another request. Use a new key for each new request.",
  "instance": "/api/v1/carousels",
  "code": "idempotency_key_reused",
  "requestId": "f58c5e28-c256-4044-a601-c09b7376430d"
}
```

```
$ curl -i -X GET http://localhost:3198/api/v1/carousels/d2fb0b03-d826-86af-8501-6d2bce1d5507 -H "Authorization: Bearer $KEY"
HTTP/1.1 200 OK
access-control-allow-origin: *
content-type: application/json
ratelimit-limit: 120
ratelimit-remaining: 114
ratelimit-reset: 57
x-request-id: a5aa5595-12a8-44c9-b670-188c01f6a6dd

{
  "status": "draft",
  "revision": 1,
  "videoId": null,
  "videoStatus": "ready",
  "videoErrorCode": null,
  "url": "http://localhost:3198/carousels/sc_d2fb0b03-d826-86af-8501-6d2bce1d5507/d2fb0b03-d826-86af-8501-6d2bce1d5507",
  "title": "Made over HTTP",
  "aspect": "4:5",
  "canvas": {
    "width": 1080,
    "height": 1350
  },
  "slots": [
    "sl_f5e346c1bdc0"
  ],
  "slides": [
    {
      "id": "sl_f5e346c1bdc0",
      "number": 1,
      "background": "#18181b",
      "pos": {
        "x": 0,
        "y": 0
      },
      "layers": []
    }
  ],
  "frames": [],
  "looseLayers": []
}
```

## Errors

```
$ curl -i -X GET 'http://localhost:3198/api/v1/carousels?limit=0' -H "Authorization: Bearer $KEY"
HTTP/1.1 400 Bad Request
access-control-allow-origin: *
content-type: application/problem+json
ratelimit-limit: 120
ratelimit-remaining: 113
ratelimit-reset: 57
x-request-id: 76de9327-cd2c-42e2-97b1-a0ea2404aa7a

{
  "errors": [
    {
      "path": "limit",
      "message": "limit is a whole number from 1 to 100.",
      "expected": "1 to 100"
    }
  ],
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Invalid request",
  "status": 400,
  "detail": "The request is malformed. See errors.",
  "instance": "/api/v1/carousels",
  "code": "invalid_request",
  "requestId": "76de9327-cd2c-42e2-97b1-a0ea2404aa7a"
}
```

```
$ curl -i -X GET http://localhost:3198/api/v1/carousels/nope -H "Authorization: Bearer $KEY"
HTTP/1.1 404 Not Found
access-control-allow-origin: *
content-type: application/problem+json
ratelimit-limit: 120
ratelimit-remaining: 112
ratelimit-reset: 57
x-request-id: 28035a70-920e-4eca-8daf-19bdc8723dc3

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Not found",
  "status": 404,
  "detail": "Nothing with that id in this key's brand, or no such route.",
  "instance": "/api/v1/carousels/nope",
  "code": "not_found",
  "requestId": "28035a70-920e-4eca-8daf-19bdc8723dc3"
}
```

```
$ curl -i -X GET http://localhost:3198/api/v1/brands
HTTP/1.1 401 Unauthorized
access-control-allow-origin: *
content-type: application/problem+json
www-authenticate: Bearer
x-request-id: c1114c17-e41e-434f-a985-d8ffe4a47866

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Unauthorized",
  "status": 401,
  "detail": "Send a valid API key as Authorization: Bearer <key>.",
  "instance": "/api/v1/brands",
  "code": "unauthorized",
  "requestId": "c1114c17-e41e-434f-a985-d8ffe4a47866"
}
```

## No YouTube: the team has a channel, its videos, and a post that goes to it and to Instagram

```
$ curl -i -X GET http://localhost:3198/api/v1/source-posts -H "Authorization: Bearer $KEY"
HTTP/1.1 200 OK
access-control-allow-origin: *
content-type: application/json
ratelimit-limit: 120
ratelimit-remaining: 110
ratelimit-reset: 57
x-request-id: dede7536-431a-4104-acd0-e9528c149d95

{
  "data": [
    {
      "id": "pig",
      "platform": "instagram",
      "accountId": "ig",
      "mediaType": "video",
      "surface": null,
      "durationMs": null,
      "permalink": "https://www.instagram.com/p/a/",
      "postedAt": "1970-01-01T00:00:02.000Z",
      "hasCover": false,
      "caption": "My reel",
      "accountName": "olive.ig",
      "blocked": null,
      "conversionId": null
    }
  ],
  "nextCursor": null,
  "hasMore": false,
  "brandId": "ad790202-e7c1-4f3c-9efb-0bd5a7ef874b"
}
```

```
$ curl -i -X GET 'http://localhost:3198/api/v1/post-targets?carouselId=d2fb0b03-d826-86af-8501-6d2bce1d5507' -H "Authorization: Bearer $KEY"
HTTP/1.1 200 OK
access-control-allow-origin: *
content-type: application/json
ratelimit-limit: 120
ratelimit-remaining: 109
ratelimit-reset: 57
x-request-id: 9841bd78-7db1-48fb-b827-1150f3b2d77f

{
  "data": [
    {
      "accountId": "ig",
      "platform": "instagram",
      "handle": "olive.ig",
      "displayName": null,
      "blocked": "missing_scope",
      "format": "photo",
      "captionMax": 2200,
      "notices": [],
      "settings": {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "properties": {
          "cover": {
            "oneOf": [
              {
                "type": "object",
                "properties": {
                  "kind": {
                    "type": "string",
                    "const": "frame"
                  },
                  "ms": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 9007199254740991
                  }
                },
                "required": [
                  "kind",
                  "ms"
                ]
              },
              {
                "type": "object",
                "properties": {
                  "kind": {
                    "type": "string",
                    "const": "image"
                  },
                  "mediaId": {
                    "type": "string",
                    "minLength": 1
                  }
                },
                "required": [
                  "kind",
                  "mediaId"
                ]
              }
            ]
          },
          "trial": {
            "type": "object",
            "properties": {
   
…
```

```
$ curl -i -X GET http://localhost:3198/api/v1/posts -H "Authorization: Bearer $KEY"
HTTP/1.1 200 OK
access-control-allow-origin: *
content-type: application/json
ratelimit-limit: 120
ratelimit-remaining: 108
ratelimit-reset: 57
x-request-id: c9e12ff9-b32c-4040-a2d7-0a9740d3ce10

{
  "data": [
    {
      "id": "ppig",
      "brandId": "ad790202-e7c1-4f3c-9efb-0bd5a7ef874b",
      "source": "upload",
      "carouselExportId": null,
      "carouselId": null,
      "conversionId": null,
      "caption": "To Instagram",
      "scheduledAt": "2100-01-01T00:00:00.000Z",
      "createdAt": "1970-01-01T00:00:00.005Z",
      "updatedAt": "2026-12-30T18:41:55.000Z",
      "status": "scheduled",
      "mediaCount": 0,
      "cover": {
        "mediaId": null,
        "kind": "image",
        "exportId": null
      },
      "accounts": [
        {
          "jobId": "j1",
          "accountId": "ig",
          "platform": "instagram",
          "accountName": "olive.ig",
          "status": "scheduled",
          "format": null,
          "permalink": null,
          "errorCode": null
        }
      ]
    }
  ],
  "nextCursor": null,
  "hasMore": false
}
```

```
$ curl -i -X GET 'http://localhost:3198/api/v1/post-syncs?syncIds=sig&syncIds=syt' -H "Authorization: Bearer $KEY"
HTTP/1.1 200 OK
access-control-allow-origin: *
content-type: application/json
ratelimit-limit: 120
ratelimit-remaining: 107
ratelimit-reset: 57
x-request-id: 6b415ffc-73f5-46cd-b89e-457cb0b746ae

{
  "data": [
    {
      "syncId": "sig",
      "accountId": "ig",
      "status": "complete",
      "error": null,
      "trigger": "refresh",
      "startedAt": "1970-01-01T00:00:00.001Z",
      "finishedAt": null,
      "lastSyncedAt": null
    }
  ],
  "nextCursor": null,
  "hasMore": false
}
```

```
$ curl -i -X DELETE http://localhost:3198/api/v1/posts/ppyt -H "Authorization: Bearer $KEY"
HTTP/1.1 404 Not Found
access-control-allow-origin: *
content-type: application/problem+json
ratelimit-limit: 120
ratelimit-remaining: 106
ratelimit-reset: 57
x-request-id: b9b64312-36da-4dfb-ae58-99b88cfc7209

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Not found",
  "status": 404,
  "detail": "Nothing with that id in this key's brand, or no such route.",
  "instance": "/api/v1/posts/ppyt",
  "code": "not_found",
  "requestId": "b9b64312-36da-4dfb-ae58-99b88cfc7209"
}
```

```
$ curl -i -X PATCH http://localhost:3198/api/v1/posts/ppyt -H 'Content-Type: application/json' -d '{"scheduledAt":"2026-12-31T18:42:03.683Z"}' -H "Authorization: Bearer $KEY"
HTTP/1.1 404 Not Found
access-control-allow-origin: *
content-type: application/problem+json
ratelimit-limit: 120
ratelimit-remaining: 105
ratelimit-reset: 57
x-request-id: d0d8d4ee-f938-43f5-ac92-12371a27d775

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Not found",
  "status": 404,
  "detail": "Nothing with that id in this key's brand, or no such route.",
  "instance": "/api/v1/posts/ppyt",
  "code": "not_found",
  "requestId": "d0d8d4ee-f938-43f5-ac92-12371a27d775"
}
```

```
$ curl -i -X POST http://localhost:3198/api/v1/conversions -H 'Content-Type: application/json' -d '{"postId":"pyt"}' -H "Authorization: Bearer $KEY"
HTTP/1.1 404 Not Found
access-control-allow-origin: *
content-type: application/problem+json
ratelimit-limit: 120
ratelimit-remaining: 104
ratelimit-reset: 57
x-request-id: 54297868-e9b6-43d1-beb0-0266b3b1feea

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Not found",
  "status": 404,
  "detail": "Nothing with that id in this key's brand, or no such route.",
  "instance": "/api/v1/conversions",
  "code": "not_found",
  "requestId": "54297868-e9b6-43d1-beb0-0266b3b1feea"
}
```

## A key of a member, with every scope

```
$ curl -i -X GET http://localhost:3198/api/v1/carousels -H "Authorization: Bearer $KEY"
HTTP/1.1 200 OK
access-control-allow-origin: *
content-type: application/json
ratelimit-limit: 120
ratelimit-remaining: 119
ratelimit-reset: 56
x-request-id: 5363b4c9-acec-4177-9cf1-5a08ab8382a7

{
  "data": [
    {
      "id": "d2fb0b03-d826-86af-8501-6d2bce1d5507",
      "conversionId": "sc_d2fb0b03-d826-86af-8501-6d2bce1d5507",
      "brandId": "ad790202-e7c1-4f3c-9efb-0bd5a7ef874b",
      "status": "draft",
      "attempt": 1,
      "errorCode": null,
      "title": "Made over HTTP",
      "revision": 1,
      "model": null,
      "plannedDay": null,
      "videoProjectId": null,
      "createdAt": "2026-12-30T18:42:03.000Z",
      "updatedAt": "2026-12-30T18:42:03.000Z",
      "slideCount": 1,
      "cover": {
        "aspect": "4:5",
        "slide": {
          "id": "sl_f5e346c1bdc0",
          "layers": []
        }
      }
    }
  ],
  "nextCursor": null,
  "hasMore": false
}
```

```
$ curl -i -X GET http://localhost:3198/api/v1/billing -H "Authorization: Bearer $KEY"
HTTP/1.1 403 Forbidden
access-control-allow-origin: *
content-type: application/problem+json
ratelimit-limit: 120
ratelimit-remaining: 118
ratelimit-reset: 56
x-request-id: a7d32ed3-0033-4c0d-b65d-d2f17755f70a

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Forbidden",
  "status": 403,
  "detail": "Your role in this brand does not allow this.",
  "instance": "/api/v1/billing",
  "code": "forbidden",
  "requestId": "a7d32ed3-0033-4c0d-b65d-d2f17755f70a"
}
```

```
$ curl -i -X POST http://localhost:3198/api/v1/billing/portal-sessions -H "Authorization: Bearer $KEY"
HTTP/1.1 403 Forbidden
access-control-allow-origin: *
content-type: application/problem+json
ratelimit-limit: 120
ratelimit-remaining: 117
ratelimit-reset: 56
x-request-id: e5e5b706-463a-4b1c-a57c-2359e000b1fd

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Forbidden",
  "status": 403,
  "detail": "Your role in this brand does not allow this.",
  "instance": "/api/v1/billing/portal-sessions",
  "code": "forbidden",
  "requestId": "e5e5b706-463a-4b1c-a57c-2359e000b1fd"
}
```

```
$ curl -i -X POST http://localhost:3198/api/v1/invites -H 'Content-Type: application/json' -d '{"emails":["a@example.com"],"role":"member"}' -H "Authorization: Bearer $KEY"
HTTP/1.1 403 Forbidden
access-control-allow-origin: *
content-type: application/problem+json
ratelimit-limit: 120
ratelimit-remaining: 116
ratelimit-reset: 56
x-request-id: 8f0752f2-6db3-43a0-823b-c96b36df4d0d

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Forbidden",
  "status": 403,
  "detail": "Your role in this brand does not allow this.",
  "instance": "/api/v1/invites",
  "code": "forbidden",
  "requestId": "8f0752f2-6db3-43a0-823b-c96b36df4d0d"
}
```

## The owner, for comparison

```
$ curl -i -X GET http://localhost:3198/api/v1/billing -H "Authorization: Bearer $KEY"
HTTP/1.1 200 OK
access-control-allow-origin: *
content-type: application/json
ratelimit-limit: 120
ratelimit-remaining: 103
ratelimit-reset: 56
x-request-id: 414d5da2-5ed9-4c44-893d-b2ff40b25a45

{
  "brandId": "ad790202-e7c1-4f3c-9efb-0bd5a7ef874b",
  "brandName": "Olive Owner Studio",
  "plan": null,
  "freeCalls": {
    "used": 7,
    "limit": 100,
    "resetsAt": "2027-01-04T00:00:00.000Z"
  },
  "walletBalanceUsd": 0,
  "billingUrl": "http://localhost:3198/billing?brand=ad790202-e7c1-4f3c-9efb-0bd5a7ef874b",
  "upgradeUrl": "http://localhost:3198/billing/upgrade?brand=ad790202-e7c1-4f3c-9efb-0bd5a7ef874b"
}
```

## A key with only the read scope

```
$ curl -i -X POST http://localhost:3198/api/v1/carousels -H 'Content-Type: application/json' -d '{"title":"No"}' -H "Authorization: Bearer $KEY"
HTTP/1.1 403 Forbidden
access-control-allow-origin: *
content-type: application/problem+json
ratelimit-limit: 120
ratelimit-remaining: 119
ratelimit-reset: 56
x-request-id: 5a97cee0-6781-4c66-bc14-f57af8bdf0ab

{
  "requiredScope": "write",
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Insufficient scope",
  "status": 403,
  "detail": "This key lacks the write scope.",
  "instance": "/api/v1/carousels",
  "code": "insufficient_scope",
  "requestId": "5a97cee0-6781-4c66-bc14-f57af8bdf0ab"
}
```

## Over the rate limit

```
$ curl -i -X GET http://localhost:3198/api/v1/brands -H "Authorization: Bearer $KEY"
HTTP/1.1 429 Too Many Requests
access-control-allow-origin: *
content-type: application/problem+json
ratelimit-limit: 120
ratelimit-remaining: 0
ratelimit-reset: 55
retry-after: 55
x-request-id: 41488a80-c699-4c65-a79a-2f5f22320cec

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Rate limited",
  "status": 429,
  "detail": "Too many requests. Wait for Retry-After seconds.",
  "instance": "/api/v1/brands",
  "code": "rate_limited",
  "requestId": "41488a80-c699-4c65-a79a-2f5f22320cec"
}
```

## The OpenAPI spec needs no key

```
$ curl -i -X GET http://localhost:3198/api/v1/openapi.json
HTTP/1.1 200 OK
access-control-allow-origin: *
content-type: application/json
x-request-id: a14dda3d-a45a-492c-b695-fd70a752fd90

{
  "openapi": "3.1.0",
  "info": {
    "title": "glendy API",
    "version": "1.0.0",
    "description": "Everything an AI agent can do in glendy over MCP, over HTTP. An API key belongs to one brand, and does what its scopes and your role in the brand allow. 120 requests per 60 seconds for each key."
  },
  "servers": [
    {
      "url": "http://localhost:3198/api/v1"
    }
  ],
  "security": [
    {
      "apiKey": []
    }
  ],
  "tags": [
    {
      "name": "Brand and team"
    },
    {
      "name": "Billing"
    },
    {
      "name": "Carousels"
    },
    {
      "name": "Frames"
    },
    {
      "name": "Slide comments"
    },
    {
      "name": "Exports"
    },
    {
      "name": "Styles"
    },
    {
      "name": "Uploads"
    },
    {
      "name": "Image generation"
    },
    {
      "name": "Source posts"
    },
    {
      "name": "Posts"
    }
  ],
  "paths": {
    "/brands": {
      "get": {
        "operationId": "list_brands",
        "tags": [
          "Brand and team"
        ],
        "summary": "List the brand of the key",
        "description": "A key belongs to one brand, so the list has one item, with your role in it.",
        "x-required-scope": "read",
        "parameters": [
          {
            "name": "limit",
            "in": "query",
            "required": false,
            "description": "The most items to return.",
            "schema": {
              "type": "integer",
              "minimum": 1,
              "maximum": 1
…
```

## After the key is revoked

```
$ curl -i -X GET http://localhost:3198/api/v1/carousels -H "Authorization: Bearer $KEY"
HTTP/1.1 401 Unauthorized
access-control-allow-origin: *
content-type: application/problem+json
www-authenticate: Bearer
x-request-id: 5c717e74-9308-49ab-b553-b3f59d5b64eb

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Unauthorized",
  "status": 401,
  "detail": "Send a valid API key as Authorization: Bearer <key>.",
  "instance": "/api/v1/carousels",
  "code": "unauthorized",
  "requestId": "5c717e74-9308-49ab-b553-b3f59d5b64eb"
}
```
