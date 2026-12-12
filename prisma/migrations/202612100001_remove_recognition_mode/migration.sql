BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE "recognition_batches", "recognition_tasks" IN ACCESS EXCLUSIVE MODE;

DO $migration$
DECLARE
    migrated bigint;
BEGIN
    -- The original files and coordinates are immutable. A replacement only changes an attempt.
    WITH region_sets AS (
        SELECT "imageId",
            json_agg(json_build_object('x', x, 'y', y, 'width', width, 'height', height)
                     ORDER BY position) AS boxes
        FROM "recognition_regions"
        GROUP BY "imageId"
    ), image_sets AS (
        SELECT b.id,
            lower(b.processing::text) AS processing,
            count(*) AS image_count,
            bool_and(r.boxes IS NOT NULL) AS has_regions,
            bool_or(i.id = b.id) AS before_multi_image,
            json_agg(
                CASE WHEN b.processing = 'SINGLE'
                    THEN json_build_object('fileId', i."fileId")
                    ELSE json_build_object('fileId', i."fileId", 'regions', r.boxes)
                END ORDER BY i.position
            ) AS images
        FROM "recognition_batches" b
        JOIN "recognition_batch_images" i ON i."batchId" = b.id
        LEFT JOIN region_sets r ON r."imageId" = i.id
        GROUP BY b.id, b.processing
    ), payloads AS (
        SELECT b."requestHash" AS old_hash, i.*,
            json_build_object('protocol', 1, 'fileId', i.images->0->'fileId',
                'mode', lower(b.mode::text), 'regions', i.images->0->'regions') AS old_single,
            json_build_object('protocol', 2, 'mode', lower(b.mode::text),
                'processing', i.processing, 'images', i.images) AS old_multi,
            json_build_object('protocol', 1, 'fileId', i.images->0->'fileId',
                'regions', i.images->0->'regions') AS new_single,
            json_build_object('protocol', 2, 'processing', i.processing,
                'images', i.images) AS new_multi
        FROM image_sets i
        JOIN "recognition_batches" b USING (id)
        WHERE i.has_regions AND i.images->0->>'fileId' = b."inputFileId"::text
    ), identified AS (
        -- All strings in these payloads are UUIDs or fixed enum values. Removing JSON formatting
        -- spaces matches JSON.stringify without changing any payload values or property order.
        SELECT p.id, CASE
            WHEN p.image_count = 1 AND p.processing = 'multiple' AND (
                p.before_multi_image OR p.old_hash = encode(sha256(convert_to(translate(p.old_single::text, ' ', ''), 'UTF8')), 'hex')
            ) THEN p.new_single
            WHEN p.old_hash = encode(sha256(convert_to(translate(p.old_multi::text, ' ', ''), 'UTF8')), 'hex')
                THEN p.new_multi
        END AS payload
        FROM payloads p
    )
    UPDATE "recognition_batches" b
    SET "requestHash" = encode(sha256(convert_to(translate(i.payload::text, ' ', ''), 'UTF8')), 'hex')
    FROM identified i
    WHERE b.id = i.id AND i.payload IS NOT NULL;

    GET DIAGNOSTICS migrated = ROW_COUNT;
    IF migrated <> (SELECT count(*) FROM "recognition_batches") THEN
        RAISE EXCEPTION 'Could not reconstruct every original recognition batch request. No mode fields were dropped.';
    END IF;
END;
$migration$;

ALTER TABLE "recognition_tasks" DROP COLUMN "mode";
ALTER TABLE "recognition_batches" DROP COLUMN "mode";
DROP TYPE "RecognitionMode";
COMMIT;
