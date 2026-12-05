USE cloud_market;

-- 기존 상품과 이미지 행을 보존하면서 지도 좌표와 업로드 이미지 저장 컬럼을 추가한다.
SET @add_coordinates = CONCAT_WS(', ',
    IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'latitude'), NULL, 'ADD COLUMN latitude DECIMAL(9,6) NULL'),
    IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'longitude'), NULL, 'ADD COLUMN longitude DECIMAL(9,6) NULL'));
SET @ddl = IF(@add_coordinates = '', 'SELECT 1', CONCAT('ALTER TABLE products ', @add_coordinates));
PREPARE migration FROM @ddl;
EXECUTE migration;
DEALLOCATE PREPARE migration;

SET @ddl = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_images' AND COLUMN_NAME = 'image_data'),
    'SELECT 1', 'ALTER TABLE product_images ADD COLUMN image_data MEDIUMBLOB NULL');
PREPARE migration FROM @ddl;
EXECUTE migration;
DEALLOCATE PREPARE migration;
