## Read, with the limits and a request ID

```
$ curl -i -X GET http://localhost:3198/api/v1/brands -H 'X-Request-Id: verify-1' -H "Authorization: Bearer $KEY"
HTTP/1.1 200 OK
access-control-allow-origin: *
content-type: application/json
ratelimit-limit: 120
ratelimit-remaining: 119
ratelimit-reset: 22
x-request-id: verify-1

{
  "data": [
    {
      "id": "0d58ae69-d1bc-42ed-a077-6f43e81673b2",
      "name": "Olive Owner Studio",
      "role": "owner",
      "createdAt": "2026-12-30T19:28:19.000Z",
      "updatedAt": "2026-12-30T19:28:19.000Z"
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
ratelimit-reset: 22
x-request-id: 647fa0a8-5021-44a6-ae46-add42bd5b6e5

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
location: /api/v1/carousels/830c9ff1-b434-84f1-bab6-a39c80ef761d
ratelimit-limit: 120
ratelimit-remaining: 117
ratelimit-reset: 22
x-request-id: 51b4b574-573b-4313-be95-89cb14fa16f3

{
  "conversionId": "sc_830c9ff1-b434-84f1-bab6-a39c80ef761d",
  "carousel": {
    "id": "830c9ff1-b434-84f1-bab6-a39c80ef761d",
    "conversionId": "sc_830c9ff1-b434-84f1-bab6-a39c80ef761d",
    "brandId": "0d58ae69-d1bc-42ed-a077-6f43e81673b2",
    "status": "draft",
    "attempt": 1,
    "errorCode": null,
    "title": "Made over HTTP",
    "revision": 1,
    "model": null,
    "progress": null,
    "plannedDay": null,
    "videoProjectId": null,
    "createdAt": "2026-12-30T19:28:38.000Z",
    "updatedAt": "2026-12-30T19:28:38.000Z"
  },
  "url": "http://localhost:3198/carousels/sc_830c9ff1-b434-84f1-bab6-a39c80ef761d/830c9ff1-b434-84f1-bab6-a39c80ef761d"
}
```

```
$ curl -i -X POST http://localhost:3198/api/v1/carousels -H 'Content-Type: application/json' -H 'Idempotency-Key: verify-create-1' -d '{"title":"Made over HTTP"}' -H "Authorization: Bearer $KEY"
HTTP/1.1 201 Created
access-control-allow-origin: *
content-type: application/json
idempotency-replayed: true
location: /api/v1/carousels/830c9ff1-b434-84f1-bab6-a39c80ef761d
ratelimit-limit: 120
ratelimit-remaining: 116
ratelimit-reset: 22
x-request-id: 95dcfc9f-b5c2-488b-98ff-eb62e6512c2e

{
  "conversionId": "sc_830c9ff1-b434-84f1-bab6-a39c80ef761d",
  "carousel": {
    "id": "830c9ff1-b434-84f1-bab6-a39c80ef761d",
    "conversionId": "sc_830c9ff1-b434-84f1-bab6-a39c80ef761d",
    "brandId": "0d58ae69-d1bc-42ed-a077-6f43e81673b2",
    "status": "draft",
    "attempt": 1,
    "errorCode": null,
    "title": "Made over HTTP",
    "revision": 1,
    "model": null,
    "progress": null,
    "plannedDay": null,
    "videoProjectId": null,
    "createdAt": "2026-12-30T19:28:38.000Z",
    "updatedAt": "2026-12-30T19:28:38.000Z"
  },
  "url": "http://localhost:3198/carousels/sc_830c9ff1-b434-84f1-bab6-a39c80ef761d/830c9ff1-b434-84f1-bab6-a39c80ef761d"
}
```

```
$ curl -i -X POST http://localhost:3198/api/v1/carousels -H 'Content-Type: application/json' -H 'Idempotency-Key: verify-create-1' -d '{"title":"Another"}' -H "Authorization: Bearer $KEY"
HTTP/1.1 422 Unprocessable Entity
access-control-allow-origin: *
content-type: application/problem+json
ratelimit-limit: 120
ratelimit-remaining: 115
ratelimit-reset: 22
x-request-id: 3923f46d-8421-4f1a-a9d3-58b165509916

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Idempotency key reused",
  "status": 422,
  "detail": "This Idempotency-Key was sent with another request. Use a new key for each new request.",
  "instance": "/api/v1/carousels",
  "code": "idempotency_key_reused",
  "requestId": "3923f46d-8421-4f1a-a9d3-58b165509916"
}
```

```
$ curl -i -X GET http://localhost:3198/api/v1/carousels/830c9ff1-b434-84f1-bab6-a39c80ef761d -H "Authorization: Bearer $KEY"
HTTP/1.1 200 OK
access-control-allow-origin: *
content-type: application/json
ratelimit-limit: 120
ratelimit-remaining: 114
ratelimit-reset: 22
x-request-id: 9f69ff28-61c8-4dcd-be89-3ef69161b395

{
  "status": "draft",
  "revision": 1,
  "videoId": null,
  "videoStatus": "ready",
  "videoErrorCode": null,
  "url": "http://localhost:3198/carousels/sc_830c9ff1-b434-84f1-bab6-a39c80ef761d/830c9ff1-b434-84f1-bab6-a39c80ef761d",
  "title": "Made over HTTP",
  "aspect": "4:5",
  "canvas": {
    "width": 1080,
    "height": 1350
  },
  "slots": [
    "sl_52182bd2e9cd"
  ],
  "slides": [
    {
      "id": "sl_52182bd2e9cd",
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
ratelimit-reset: 22
x-request-id: 39f2d36d-5af4-450f-82f3-6ed154ff16f5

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
  "requestId": "39f2d36d-5af4-450f-82f3-6ed154ff16f5"
}
```

```
$ curl -i -X GET http://localhost:3198/api/v1/carousels/nope -H "Authorization: Bearer $KEY"
HTTP/1.1 404 Not Found
access-control-allow-origin: *
content-type: application/problem+json
ratelimit-limit: 120
ratelimit-remaining: 112
ratelimit-reset: 22
x-request-id: dd028779-c20a-483a-a971-898cb35a2a64

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Not found",
  "status": 404,
  "detail": "Nothing with that id in this key's brand, or no such route.",
  "instance": "/api/v1/carousels/nope",
  "code": "not_found",
  "requestId": "dd028779-c20a-483a-a971-898cb35a2a64"
}
```

```
$ curl -i -X GET http://localhost:3198/api/v1/brands
HTTP/1.1 401 Unauthorized
access-control-allow-origin: *
content-type: application/problem+json
www-authenticate: Bearer
x-request-id: 137351d5-231c-40ab-bc63-b3982b921d41

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Unauthorized",
  "status": 401,
  "detail": "Send a valid API key as Authorization: Bearer <key>.",
  "instance": "/api/v1/brands",
  "code": "unauthorized",
  "requestId": "137351d5-231c-40ab-bc63-b3982b921d41"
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
ratelimit-reset: 22
x-request-id: 88f4101e-a9d4-4106-a1c9-3321575d875e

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
  "brandId": "0d58ae69-d1bc-42ed-a077-6f43e81673b2"
}
```

```
$ curl -i -X GET 'http://localhost:3198/api/v1/post-targets?carouselId=830c9ff1-b434-84f1-bab6-a39c80ef761d' -H "Authorization: Bearer $KEY"
HTTP/1.1 200 OK
access-control-allow-origin: *
content-type: application/json
ratelimit-limit: 120
ratelimit-remaining: 109
ratelimit-reset: 22
x-request-id: d9f2b0f9-8dab-4b5b-adec-afead8a5167d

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
ratelimit-reset: 22
x-request-id: cb907fca-70d0-4746-bd6f-e22378ef8d17

{
  "data": [
    {
      "id": "ppig",
      "brandId": "0d58ae69-d1bc-42ed-a077-6f43e81673b2",
      "source": "upload",
      "carouselExportId": null,
      "carouselId": null,
      "conversionId": null,
      "caption": "To Instagram",
      "scheduledAt": "2100-01-01T00:00:00.000Z",
      "createdAt": "1970-01-01T00:00:00.005Z",
      "updatedAt": "2026-12-30T19:28:31.000Z",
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
ratelimit-reset: 22
x-request-id: 408b34d9-6e47-4a81-9248-99a84de22e26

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
ratelimit-reset: 22
x-request-id: 33a26720-6eea-4bed-b7b8-83133af26d32

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Not found",
  "status": 404,
  "detail": "Nothing with that id in this key's brand, or no such route.",
  "instance": "/api/v1/posts/ppyt",
  "code": "not_found",
  "requestId": "33a26720-6eea-4bed-b7b8-83133af26d32"
}
```

```
$ curl -i -X PATCH http://localhost:3198/api/v1/posts/ppyt -H 'Content-Type: application/json' -d '{"scheduledAt":"2026-12-31T19:28:38.559Z"}' -H "Authorization: Bearer $KEY"
HTTP/1.1 404 Not Found
access-control-allow-origin: *
content-type: application/problem+json
ratelimit-limit: 120
ratelimit-remaining: 105
ratelimit-reset: 22
x-request-id: efefa322-4bab-4474-b9d8-44a059fdb617

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Not found",
  "status": 404,
  "detail": "Nothing with that id in this key's brand, or no such route.",
  "instance": "/api/v1/posts/ppyt",
  "code": "not_found",
  "requestId": "efefa322-4bab-4474-b9d8-44a059fdb617"
}
```

```
$ curl -i -X POST http://localhost:3198/api/v1/conversions -H 'Content-Type: application/json' -d '{"postId":"pyt"}' -H "Authorization: Bearer $KEY"
HTTP/1.1 404 Not Found
access-control-allow-origin: *
content-type: application/problem+json
ratelimit-limit: 120
ratelimit-remaining: 104
ratelimit-reset: 22
x-request-id: 78cc8f69-38e3-452a-9777-07c1cf871764

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Not found",
  "status": 404,
  "detail": "Nothing with that id in this key's brand, or no such route.",
  "instance": "/api/v1/conversions",
  "code": "not_found",
  "requestId": "78cc8f69-38e3-452a-9777-07c1cf871764"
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
ratelimit-reset: 21
x-request-id: babae84d-7df7-45c2-b387-eced32dd637b

{
  "data": [
    {
      "id": "830c9ff1-b434-84f1-bab6-a39c80ef761d",
      "conversionId": "sc_830c9ff1-b434-84f1-bab6-a39c80ef761d",
      "brandId": "0d58ae69-d1bc-42ed-a077-6f43e81673b2",
      "status": "draft",
      "attempt": 1,
      "errorCode": null,
      "title": "Made over HTTP",
      "revision": 1,
      "model": null,
      "plannedDay": null,
      "videoProjectId": null,
      "createdAt": "2026-12-30T19:28:38.000Z",
      "updatedAt": "2026-12-30T19:28:38.000Z",
      "slideCount": 1,
      "cover": {
        "aspect": "4:5",
        "slide": {
          "id": "sl_52182bd2e9cd",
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
ratelimit-reset: 21
x-request-id: fd26e13c-e5be-4aa2-9938-dcfc40035e2b

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Forbidden",
  "status": 403,
  "detail": "Your role in this brand does not allow this.",
  "instance": "/api/v1/billing",
  "code": "forbidden",
  "requestId": "fd26e13c-e5be-4aa2-9938-dcfc40035e2b"
}
```

```
$ curl -i -X POST http://localhost:3198/api/v1/billing/portal-sessions -H "Authorization: Bearer $KEY"
HTTP/1.1 403 Forbidden
access-control-allow-origin: *
content-type: application/problem+json
ratelimit-limit: 120
ratelimit-remaining: 117
ratelimit-reset: 21
x-request-id: 82712fa1-cae8-40bc-9644-edec9208a336

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Forbidden",
  "status": 403,
  "detail": "Your role in this brand does not allow this.",
  "instance": "/api/v1/billing/portal-sessions",
  "code": "forbidden",
  "requestId": "82712fa1-cae8-40bc-9644-edec9208a336"
}
```

```
$ curl -i -X POST http://localhost:3198/api/v1/invites -H 'Content-Type: application/json' -d '{"emails":["a@example.com"],"role":"member"}' -H "Authorization: Bearer $KEY"
HTTP/1.1 403 Forbidden
access-control-allow-origin: *
content-type: application/problem+json
ratelimit-limit: 120
ratelimit-remaining: 116
ratelimit-reset: 21
x-request-id: 45aa0d3b-ac59-4258-b138-ab7e2b1ac4d0

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Forbidden",
  "status": 403,
  "detail": "Your role in this brand does not allow this.",
  "instance": "/api/v1/invites",
  "code": "forbidden",
  "requestId": "45aa0d3b-ac59-4258-b138-ab7e2b1ac4d0"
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
ratelimit-reset: 21
x-request-id: 5a11e047-ed9c-4c6f-8236-0f156851aff1

{
  "brandId": "0d58ae69-d1bc-42ed-a077-6f43e81673b2",
  "brandName": "Olive Owner Studio",
  "plan": null,
  "freeCalls": {
    "used": 7,
    "limit": 100,
    "resetsAt": "2027-01-04T00:00:00.000Z"
  },
  "walletBalanceUsd": 0,
  "billingUrl": "http://localhost:3198/billing?brand=0d58ae69-d1bc-42ed-a077-6f43e81673b2",
  "upgradeUrl": "http://localhost:3198/billing/upgrade?brand=0d58ae69-d1bc-42ed-a077-6f43e81673b2"
}
```

## The same key, once its owner is an admin

```
$ curl -i -X GET http://localhost:3198/api/v1/billing -H "Authorization: Bearer $KEY"
HTTP/1.1 200 OK
access-control-allow-origin: *
content-type: application/json
ratelimit-limit: 120
ratelimit-remaining: 115
ratelimit-reset: 21
x-request-id: 9679c386-e5c5-4a2f-b94b-3d4265205ce0

{
  "brandId": "0d58ae69-d1bc-42ed-a077-6f43e81673b2",
  "brandName": "Olive Owner Studio",
  "plan": null,
  "freeCalls": {
    "used": 1,
    "limit": 100,
    "resetsAt": "2027-01-04T00:00:00.000Z"
  },
  "walletBalanceUsd": 0,
  "billingUrl": "http://localhost:3198/billing?brand=0d58ae69-d1bc-42ed-a077-6f43e81673b2",
  "upgradeUrl": "http://localhost:3198/billing/upgrade?brand=0d58ae69-d1bc-42ed-a077-6f43e81673b2"
}
```

```
$ curl -i -X POST http://localhost:3198/api/v1/billing/portal-sessions -H "Authorization: Bearer $KEY"
HTTP/1.1 422 Unprocessable Entity
access-control-allow-origin: *
content-type: application/problem+json
ratelimit-limit: 120
ratelimit-remaining: 114
ratelimit-reset: 21
x-request-id: 6593c8d3-7c03-4f82-bef7-1bedf07e1679

{
  "upgradeUrl": "http://localhost:3198/billing/upgrade?brand=0d58ae69-d1bc-42ed-a077-6f43e81673b2",
  "type": "http://localhost:3198/docs/api#errors",
  "title": "No plan",
  "status": 422,
  "detail": "This brand has no paid plan yet, so there is no portal. upgradeUrl starts one.",
  "instance": "/api/v1/billing/portal-sessions",
  "code": "no_plan",
  "requestId": "6593c8d3-7c03-4f82-bef7-1bedf07e1679"
}
```

## A feature that is on only for some accounts

```
$ curl -i -X GET http://localhost:3198/api/v1/videos -H "Authorization: Bearer $KEY"
HTTP/1.1 403 Forbidden
access-control-allow-origin: *
content-type: application/problem+json
ratelimit-limit: 120
ratelimit-remaining: 102
ratelimit-reset: 21
x-request-id: 8e44c8b5-3754-46e0-acba-fea3f9e6bcba

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Feature not enabled",
  "status": 403,
  "detail": "This feature is on only for some accounts, and not for yours.",
  "instance": "/api/v1/videos",
  "code": "feature_not_enabled",
  "requestId": "8e44c8b5-3754-46e0-acba-fea3f9e6bcba"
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
ratelimit-reset: 20
x-request-id: 7bb51033-9e1d-47e1-b036-72610c909abd

{
  "requiredScope": "write",
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Insufficient scope",
  "status": 403,
  "detail": "This key lacks the write scope.",
  "instance": "/api/v1/carousels",
  "code": "insufficient_scope",
  "requestId": "7bb51033-9e1d-47e1-b036-72610c909abd"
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
ratelimit-reset: 20
retry-after: 20
x-request-id: 7d38342c-3004-410b-b09c-04ffec88ce4f

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Rate limited",
  "status": 429,
  "detail": "Too many requests. Wait for Retry-After seconds.",
  "instance": "/api/v1/brands",
  "code": "rate_limited",
  "requestId": "7d38342c-3004-410b-b09c-04ffec88ce4f"
}
```

## The OpenAPI spec needs no key

```
$ curl -i -X GET http://localhost:3198/api/v1/openapi.json
HTTP/1.1 200 OK
access-control-allow-origin: *
content-type: application/json
x-request-id: 7e3f3db7-41e7-4565-8c91-172b1d03d80e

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
    },
    {
      "name": "Auto-replies"
    },
    {
      "name": "Videos"
    },
    {
      "name": "Video comments"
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
            "description": "The most items to
…
```

## After the key is revoked

```
$ curl -i -X GET http://localhost:3198/api/v1/carousels -H "Authorization: Bearer $KEY"
HTTP/1.1 401 Unauthorized
access-control-allow-origin: *
content-type: application/problem+json
www-authenticate: Bearer
x-request-id: 9a2fa5dc-9394-4c69-ac9b-5295d67a34ac

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Unauthorized",
  "status": 401,
  "detail": "Send a valid API key as Authorization: Bearer <key>.",
  "instance": "/api/v1/carousels",
  "code": "unauthorized",
  "requestId": "9a2fa5dc-9394-4c69-ac9b-5295d67a34ac"
}
```

```
$ curl -i -X GET http://localhost:3198/api/v1/carousels -H "Authorization: Bearer $KEY"
HTTP/1.1 401 Unauthorized
access-control-allow-origin: *
content-type: application/problem+json
www-authenticate: Bearer
x-request-id: 57371aa7-188f-4bc3-b1e9-410eb8ff466d

{
  "type": "http://localhost:3198/docs/api#errors",
  "title": "Unauthorized",
  "status": 401,
  "detail": "Send a valid API key as Authorization: Bearer <key>.",
  "instance": "/api/v1/carousels",
  "code": "unauthorized",
  "requestId": "57371aa7-188f-4bc3-b1e9-410eb8ff466d"
}
```
