Urban Mobility Intelligence
Project Definition and Research Brief
Project type: Big Data Analytics
Primary domain: Urban transportation and mobility analytics
Dataset: NYC Taxi & Limousine Commission (TLC) For-Hire Vehicle High
Volume (HVFHV) trip records
Analysis period: January--December 2025
Core technologies: Hadoop HDFS, Apache Spark / PySpark, Python,
Parquet
Project status: Implementation in progress; source-data integrity
and pipeline recovery must be verified before claiming complete results.
1. Project Overview
Urban Mobility Intelligence (UMI) is a big-data analytics system that
processes large-scale urban for-hire vehicle trip records to understand
mobility patterns, travel demand, trip efficiency, geographic activity,
and data-quality issues.

The system uses a distributed storage and processing architecture. Raw
monthly TLC trip files are stored in HDFS. PySpark reads the monthly
Parquet files, validates and cleans records, enriches trip locations
with taxi-zone reference data, and produces curated datasets and
analytical outputs. The resulting data can support a dashboard or report
for exploring mobility trends.

The project is an analytics and decision-support prototype. It does
not dispatch vehicles, control traffic signals, or make real-time
operational decisions.
2. Problem Statement
Urban transport datasets are large, heterogeneous, and difficult to
analyze with ordinary single-machine workflows. Decision-makers and
researchers need a repeatable way to transform raw trip records into
reliable, interpretable mobility indicators.

This project addresses the problem by building a scalable, month-wise
data pipeline that: - stores large raw datasets in HDFS; - processes
records with Spark; - detects invalid or suspicious records using
explicit validation rules; - enriches pickup and drop-off locations with
geographic zone information; - generates monthly quality summaries and
curated data; - computes mobility indicators and spatial/temporal
patterns; - presents results in a clear analytical interface.
3. Goals and Objectives
Primary objectives
1. Build a reproducible HDFS-based data lake for monthly TLC records.
2. Implement a month-wise PySpark ETL pipeline.
3. Validate timestamps, locations, trip distance, duration, and fare
   fields.
4. Separate valid records from rejected records and retain rejection
   reasons.
5. Enrich trip records with pickup and drop-off borough/zone labels.
6. Generate monthly data-quality reports.
7. Analyze temporal and geographic demand patterns.
8. Compare months and identify notable changes in mobility indicators.
9. Provide a dashboard/report that communicates findings and
   limitations.
Out of scope
- Live GPS tracking or live traffic prediction.
- Vehicle dispatch, routing, or fleet control.
- Claims about all New York City travel; the source represents the
  selected TLC HVFHV records only.
- Causal claims about why travel demand changed without additional
  evidence.
- Production-grade public deployment or guaranteed real-time
  performance.
4. Dataset and Data Sources
Main dataset
NYC TLC For-Hire Vehicle High Volume (HVFHV) trip records, stored as
monthly Parquet files.

Expected HDFS source pattern:
/user/sinchu/urban-mobility/raw/nyc_tlc/
    fhvhv_tripdata_2025-01.parquet
    fhvhv_tripdata_2025-02.parquet
    ...
    fhvhv_tripdata_2025-12.parquet
The exact set of files and their readability must be verified in the
running environment before a final report is written.
Reference data
Taxi zone lookup CSV:
data/reference/taxi_zone_lookup.csv
It maps TLC location IDs to borough and zone names. The pipeline uses it
to enrich pickup and drop-off locations.
Important dataset caveats
- TLC schemas and field availability can vary by release; verify the
  actual schema before processing.
- A location ID may not map to a reference row; preserve null
  enrichment values and report their frequency rather than silently
  inventing labels.
- Trip records are observational administrative data, not a complete
  census of all city travel.
- Timestamp interpretation, daylight-saving transitions, and
  source-specific duration fields must be handled explicitly.
- Document the exact download/source version and any exclusions used
  in the final submission.
5. Proposed System Architecture
NYC TLC monthly Parquet files
              |
              v
       HDFS Raw Zone
              |
              v
     PySpark Monthly ETL
              |
      +-------+--------+
      |                |
      v                v
Validation         Zone enrichment
      |                |
      +-------+--------+
              |
       +------+------+
       |             |
       v             v
 Valid/cleaned   Rejected records
       |
       v
 Monthly quality reports
       |
       v
 Mobility analytics
       |
       v
 Dashboard / charts / final report
Storage layers
- Raw: immutable source Parquet files.
- Processed/cleaned: validated and enriched records.
- Rejected: records failing one or more validation rules, with
  reasons.
- Quality reports: monthly record counts and validation counts.
- Analytics: aggregated outputs for dashboard charts.
Keep raw data separate from all generated outputs. Use versioned output
folders while recovering or experimenting.
6. ETL and Data Quality Design
Validation rules currently present in the recovery pipeline
- Missing pickup datetime.
- Missing drop-off datetime.
- Missing pickup location ID.
- Missing drop-off location ID.
- Missing trip distance.
- Missing trip duration.
- Missing base passenger fare.
- Non-positive trip distance.
- Non-positive trip duration.
- Negative base passenger fare.
- Drop-off timestamp earlier than pickup timestamp, with a special
  daylight-saving-time exception for 2 November 2025 when the duration
  field supports the expected one-hour clock transition.
These rules are the current implementation, not a guarantee that they
are the only possible data-quality rules. Confirm the schema and
business meaning of each field before finalizing the methodology.
Output groups per month
1. cleaned_trips: valid records after validation and zone enrichment.
2. rejected_trips: invalid records with one or more
   invalid_reasons.
3. quality_report: monthly totals, valid/rejected counts, and
   per-rule counts.
Quality report measures
- Total records.
- Valid records.
- Rejected records.
- Count for each validation rule.
- Request-after-pickup warning count.
The report should also calculate and communicate percentages: - valid
rate = valid records / total records × 100; - rejection rate = rejected
records / total records × 100; - each rule's share of total records.

Be careful: one record may violate multiple rules, so per-rule counts
can overlap and should not be summed to estimate unique rejected
records.
7. Analytics Questions
The analysis should answer questions that can be supported by the
processed data:
Temporal mobility
- How does trip volume vary by month, day of week, and hour?
- Which periods show the highest and lowest observed demand?
- How do trip duration and distance vary across time periods?
Geographic mobility
- Which pickup boroughs and zones have the highest trip counts?
- Which drop-off boroughs and zones are most frequent?
- Which pickup-to-drop-off zone pairs are common?
- How does geographic activity vary by month and time of day?
Trip characteristics
- What are the distributions of trip distance and duration?
- How do average/median distance, duration, and base fare vary by
  month?
- Which records are rejected most often and for what reasons?
Trend and anomaly exploration
- Which monthly indicators change substantially?
- Are there unusual peaks or dips that merit investigation?
- Are observed changes consistent across volume, duration, and
  geographic measures?
Do not call a point an anomaly solely because it is large. Define the
baseline and method, then validate the result.
8. Recommended Analytics
Implement in this order, prioritizing reliable and explainable outputs:
1. Monthly trip volume and valid/rejected rates.
2. Trips by hour and day of week.
3. Trips by pickup borough and top pickup zones.
4. Trips by drop-off borough and top drop-off zones.
5. Common pickup--drop-off zone pairs.
6. Monthly distance, duration, and base-fare summaries.
7. Optional anomaly detection on aggregated daily/zone-level metrics.
8. Optional forecasting only if sufficient clean time-series data and
   evaluation time are available.
Use medians/percentiles where skewed trip distributions make averages
misleading. State the aggregation level and filters for every chart.
9. Evaluation and Acceptance Criteria
The project is ready for demonstration when: - all intended raw monthly
files are listed and readable; - the ETL completes for the declared
analysis period; - each processed month has all expected output folders
and completion markers; - representative Parquet outputs can be read
back successfully; - monthly quality totals reconcile
(total = valid + rejected); - enrichment coverage is measured and
reported; - analytics outputs are reproducible; - charts have titles,
units, date ranges, and clear aggregation definitions; - limitations and
data-quality caveats are documented.

A _SUCCESS marker alone is not sufficient proof of data integrity.
Read back sample outputs and run file-system integrity checks on
important data.
10. Known Implementation and Recovery Context
The existing implementation is in:
backend/data_processing/monthly_pipeline_recovery.py
Its current configuration uses: - HDFS base:
hdfs://localhost:9000/user/sinchu/urban-mobility - raw path:
/raw/nyc_tlc - taxi-zone lookup:
data/reference/taxi_zone_lookup.csv - output path:
/processed/diagnostic_dst_recovery_v1 - Spark master: local[2] -
driver memory: 2g - Parquet compression: gzip - shuffle partitions:
16 - HDFS replication configured as 1.

The script reads one month at a time and writes cleaned, rejected, and
quality-report outputs. It skips a month if all three corresponding
_SUCCESS markers exist. It uses overwrite mode within the
month-specific output paths.
Recovery findings recorded on 5 December 2026
- The original raw HDFS directory was previously checked with fsck
  and reported healthy at that time: 12 files, 48 blocks,
  approximately 5.96 GB, with no corrupt or missing blocks reported.
- Some generated outputs under prior diagnostic directories had
  corrupt blocks.
- A fresh April repair attempt later produced Premature EOF while
  reading block blk_1073741885 from the April raw Parquet file.
- Ubuntu also reported an I/O error accessing /usr/bin/grep, and the
  command-not-found package database reported a malformed SQLite
  database.
- A small HDFS write/read test succeeded after safe mode was turned
  off.
- These later OS and raw-read errors mean the environment's current
  storage/filesystem health is uncertain. The earlier healthy fsck
  result must not be treated as proof that the April source is still
  readable now.
- Do not format HDFS, delete NameNode/DataNode metadata, or delete raw
  data during recovery.
- Do not claim April or May has been successfully repaired until the
  new output has been read back and verified.
This is a status note, not a claim that the recovery is complete.
11. Expected Deliverables
1. HDFS raw-data layout.
2. Reproducible month-wise PySpark ETL script.
3. Cleaned/enriched monthly data.
4. Rejected records with reasons.
5. Monthly quality reports.
6. Analytics aggregation scripts and output tables.
7. Dashboard or static visualization report.
8. Technical documentation: architecture, workflow, setup, commands,
   schema, and limitations.
9. Final project report with methodology, results, evaluation,
   screenshots, and references.
10. Demonstration walkthrough.
12. Responsible Use and Limitations
- Use aggregated results for presentation; avoid exposing unnecessary
  record-level details.
- Do not infer individual identities from trip records.
- Avoid overclaiming representativeness or causality.
- Clearly label simulated, incomplete, or sample data.
- If a month fails processing, mark it as unavailable rather than
  silently filling it with fabricated values.