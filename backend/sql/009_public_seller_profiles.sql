USE cloud_market;

SET @ddl = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'reviews' AND COLUMN_NAME = 'is_public'),
    'SELECT 1', 'ALTER TABLE reviews ADD COLUMN is_public TINYINT(1) NOT NULL DEFAULT 0');
PREPARE migration FROM @ddl;
EXECUTE migration;
DEALLOCATE PREPARE migration;

CREATE TABLE IF NOT EXISTS public_reputation_analyses (
    seller_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    fingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    review_count TINYINT UNSIGNED NOT NULL,
    status ENUM('PENDING', 'READY', 'FAILED') NOT NULL,
    result_json JSON NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (seller_id) REFERENCES users(id)
) ENGINE=InnoDB;
