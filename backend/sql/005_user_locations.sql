USE cloud_market;

CREATE TABLE IF NOT EXISTS user_locations (
    user_id BIGINT UNSIGNED NOT NULL,
    region_code VARCHAR(20) NOT NULL,
    region_name VARCHAR(150) NOT NULL,
    verified_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id),
    CONSTRAINT fk_user_locations_user
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;