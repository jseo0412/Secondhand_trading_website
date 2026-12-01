USE cloud_market;

CREATE TABLE IF NOT EXISTS products (
    product_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    seller_id BIGINT UNSIGNED NOT NULL,
    title VARCHAR(120) NOT NULL,
    description TEXT NOT NULL,
    price INT UNSIGNED NOT NULL,
    category VARCHAR(40) NOT NULL,
    latitude DECIMAL(9,6) NULL,
    longitude DECIMAL(9,6) NULL,
    status ENUM('FOR_SALE', 'RESERVED', 'SOLD') NOT NULL DEFAULT 'FOR_SALE',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_products_map_seller FOREIGN KEY (seller_id) REFERENCES users(id),
    CONSTRAINT chk_products_map_coordinates CHECK (
        (latitude IS NULL AND longitude IS NULL)
        OR (latitude IS NOT NULL AND longitude IS NOT NULL
            AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180)
    ),
    INDEX idx_products_map (status, latitude),
    INDEX idx_products_category (category, product_id)
) ENGINE=InnoDB;
