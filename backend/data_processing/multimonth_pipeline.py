from pathlib import Path
from pyspark.sql import SparkSession
from pyspark.sql.functions import (
    col, when, lit, concat_ws, date_format,
    count, sum as spark_sum, coalesce,
    to_date, unix_timestamp, abs as spark_abs
)

HDFS_BASE = "hdfs://localhost:9000/user/sinchu/urban-mobility"

RAW_PATH = f"{HDFS_BASE}/raw/nyc_tlc/"
PROJECT_ROOT = Path(__file__).resolve().parents[2]
ZONE_PATH = (PROJECT_ROOT / "data" / "reference" / "taxi_zone_lookup.csv").as_uri()

CLEAN_PATH = f"{HDFS_BASE}/processed/diagnostic_dst_v2/cleaned_trips"
REJECTED_PATH = f"{HDFS_BASE}/processed/diagnostic_dst_v2/rejected_trips"
QUALITY_PATH = f"{HDFS_BASE}/processed/diagnostic_dst_v2/quality_report"

spark = (
    SparkSession.builder
    .appName("UMI_Multimonth_Data_Pipeline")
    .master("local[2]")
    .config("spark.driver.memory", "2g")
    .config("spark.sql.parquet.compression.codec", "gzip")
    .config("spark.sql.shuffle.partitions", "16")
    .config("spark.hadoop.fs.defaultFS", "hdfs://localhost:9000")
    .config("spark.hadoop.dfs.replication", "1")
    .getOrCreate()
)

spark.sparkContext.setLogLevel("WARN")

try:
    print("\n===== 1. READING 2025 RAW DATA =====")
    trips = spark.read.parquet(RAW_PATH)

    trips = trips.withColumn(
        "month", date_format(col("pickup_datetime"), "yyyy-MM")
    )

    print("Source schema:")
    trips.printSchema()

    print("\n===== 2. VALIDATING RECORDS =====")

    checks = {
        "missing_pickup_datetime": col("pickup_datetime").isNull(),
        "missing_dropoff_datetime": col("dropoff_datetime").isNull(),
        "missing_pickup_location": col("PULocationID").isNull(),
        "missing_dropoff_location": col("DOLocationID").isNull(),
        "missing_trip_distance": col("trip_miles").isNull(),
        "missing_trip_duration": col("trip_time").isNull(),
        "missing_base_fare": col("base_passenger_fare").isNull(),
        "invalid_distance": col("trip_miles") <= 0,
        "invalid_duration": col("trip_time") <= 0,
        "negative_base_fare": col("base_passenger_fare") < 0,
        "dropoff_before_pickup": (
            (col("dropoff_datetime") < col("pickup_datetime"))
            & ~(
                (to_date(col("pickup_datetime")) == lit("2025-11-02"))
                & (col("trip_time") > 0)
                & (
                    spark_abs(
                        unix_timestamp(col("dropoff_datetime"))
                        - unix_timestamp(col("pickup_datetime"))
                        + lit(3600)
                        - col("trip_time")
                    ) <= 1
                )
            )
        ),
        
    }

    for name, condition in checks.items():
        trips = trips.withColumn(
            name, when(coalesce(condition, lit(False)), lit(1)).otherwise(lit(0))
        )

    trips = trips.withColumn(
        "invalid_reasons",
        concat_ws(
            ",",
            *[
                when(col(name) == 1, lit(name))
                for name in checks
            ]
        )
    )

    invalid_condition = None
    for name in checks:
        condition = col(name) == 1
        invalid_condition = (
            condition if invalid_condition is None
            else invalid_condition | condition
        )

    rejected = trips.filter(invalid_condition)
    valid = trips.filter(~invalid_condition)

    print("\n===== 3. GENERATING QUALITY REPORT =====")

    quality_expressions = [
        count("*").alias("total_records"),
        spark_sum(when(invalid_condition, 1).otherwise(0))
        .alias("rejected_records"),
        spark_sum(when(~invalid_condition, 1).otherwise(0))
        .alias("valid_records"),
        spark_sum(
            when(
                col("request_datetime") > col("pickup_datetime"),
                1
            ).otherwise(0)
        ).alias("request_after_pickup_warning"),
    ]

    for name in checks:
        quality_expressions.append(
            spark_sum(col(name)).alias(name)
        )

    quality_report = (
        trips.groupBy("month")
        .agg(*quality_expressions)
        .orderBy("month")
    )

    print("\nMonthly quality statistics:")
    quality_report.show(12, truncate=False)

    print("\n===== 4. LOADING TAXI ZONE LOOKUP =====")

    zones = (
        spark.read
        .option("header", True)
        .option("inferSchema", True)
        .csv(ZONE_PATH)
        .select("LocationID", "Borough", "Zone")
    )

    pickup_zones = zones.select(
        col("LocationID").alias("PULocationID"),
        col("Borough").alias("pickup_borough"),
        col("Zone").alias("pickup_zone")
    )

    dropoff_zones = zones.select(
        col("LocationID").alias("DOLocationID"),
        col("Borough").alias("dropoff_borough"),
        col("Zone").alias("dropoff_zone")
    )

    enriched = (
        valid
        .drop(*checks.keys(), "invalid_reasons")
        .join(pickup_zones, on="PULocationID", how="left")
        .join(dropoff_zones, on="DOLocationID", how="left")
    )

    print("\n===== 5. SAVING PROCESSED DATA TO HDFS =====")

    (
        enriched.write
        .mode("overwrite")
        .partitionBy("month")
        .parquet(CLEAN_PATH)
    )

    (
        rejected.write
        .mode("overwrite")
        .partitionBy("month")
        .parquet(REJECTED_PATH)
    )

    (
        quality_report.write
        .mode("overwrite")
        .parquet(QUALITY_PATH)
    )

    print("\n===== PIPELINE COMPLETED =====")
    print("Cleaned data:", CLEAN_PATH)
    print("Rejected data:", REJECTED_PATH)
    print("Quality report:", QUALITY_PATH)

finally:
    spark.stop()
