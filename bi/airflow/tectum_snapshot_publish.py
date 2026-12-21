"""Airflow 2.10 template for offline publication of a staged snapshot."""
from datetime import datetime, timezone

from airflow.decorators import dag, task
from airflow.models.param import Param
from airflow.operators.python import get_current_context

import tectum_pipeline as pipeline


@dag(
    dag_id="tectum_snapshot_publish",
    start_date=datetime(2026, 12, 21, tzinfo=timezone.utc),
    schedule=None,
    catchup=False,
    max_active_runs=1,
    params={"inbox": Param(type="string", pattern=r"^[a-z0-9][a-z0-9-]{0,39}$")},
    tags=["tectum", "offline"],
)
def tectum_snapshot_publish():
    @task(retries=0)
    def validate_inputs():
        return pipeline.validate(get_current_context()["params"]["inbox"])

    @task(retries=2)
    def publish_snapshot(digest):
        return pipeline.publish(get_current_context()["params"]["inbox"], digest)

    @task(retries=0)
    def write_result_link(result):
        return pipeline.link(get_current_context()["params"]["inbox"], result)

    write_result_link(publish_snapshot(validate_inputs()))


tectum_snapshot_publish()
