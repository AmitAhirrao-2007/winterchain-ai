"""AWS integration helpers for WinterChain (SNS threshold alerts and S3 snapshots).

Never fabricates live cloud delivery: when AWS credentials or resource ARNs/buckets
are not configured in the environment, functions clearly report `local_simulation`
or `unconfigured` status while preserving local development workflows.
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import logging
import os
from typing import Any, Optional

import boto3
from botocore.exceptions import BotoCoreError, ClientError

logger = logging.getLogger("winterchain.aws")


def get_aws_status() -> dict[str, Any]:
    """Inspect AWS SDK readiness without exposing credential values."""
    region = os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION") or "us-east-1"
    sns_topic_arn = os.environ.get("AWS_SNS_TOPIC_ARN", "").strip()
    s3_bucket = os.environ.get("AWS_S3_BUCKET", "").strip()

    credentials_present = False
    try:
        session = boto3.Session(region_name=region)
        credentials_present = session.get_credentials() is not None
    except Exception:
        credentials_present = False

    return {
        "region": region,
        "credentials_configured": credentials_present,
        "sns_topic_configured": bool(sns_topic_arn),
        "sns_ready": bool(sns_topic_arn and credentials_present),
        "s3_bucket_configured": bool(s3_bucket),
        "s3_ready": bool(s3_bucket and credentials_present),
    }


def publish_threshold_alert(
    subject: str,
    payload: dict[str, Any],
    topic_arn_override: Optional[str] = None,
) -> dict[str, Any]:
    """Publish a threshold breach notification to AWS SNS, or simulate locally."""
    aws_status = get_aws_status()
    topic_arn = (topic_arn_override or os.environ.get("AWS_SNS_TOPIC_ARN") or "").strip()
    region = aws_status["region"]
    timestamp = datetime.now(timezone.utc).isoformat()

    if not topic_arn or not aws_status["credentials_configured"]:
        missing = []
        if not topic_arn:
            missing.append("AWS_SNS_TOPIC_ARN")
        if not aws_status["credentials_configured"]:
            missing.append("AWS credentials")
        reason = f"Missing {', '.join(missing)}; executed local alert simulation instead of live AWS SNS."
        logger.info("Simulated threshold alert (%s): %s", reason, subject)
        return {
            "status": "simulated",
            "mode": "local_simulation",
            "sns_configured": bool(topic_arn),
            "credentials_configured": aws_status["credentials_configured"],
            "topic_arn_configured": bool(topic_arn),
            "message_id": None,
            "timestamp": timestamp,
            "message": f"Simulated alert logged locally ({', '.join(missing)} not configured).",
            "reason": reason,
            "alert_payload": payload,
        }

    try:
        client = boto3.client("sns", region_name=region)
        response = client.publish(
            TopicArn=topic_arn,
            Subject=subject[:100],
            Message=json.dumps(payload, indent=2),
        )
        msg_id = response.get("MessageId")
        logger.info("Published AWS SNS alert MessageId=%s", msg_id)
        return {
            "status": "sent",
            "mode": "aws_sns",
            "sns_configured": True,
            "credentials_configured": True,
            "topic_arn_configured": True,
            "message_id": msg_id,
            "timestamp": timestamp,
            "message": f"Alert published to AWS SNS (MessageId: {msg_id}).",
            "reason": None,
            "alert_payload": payload,
        }
    except (ClientError, BotoCoreError) as exc:
        logger.warning("AWS SNS publish failed: %s", exc)
        return {
            "status": "error",
            "mode": "aws_sns_error",
            "sns_configured": True,
            "credentials_configured": True,
            "topic_arn_configured": True,
            "message_id": None,
            "timestamp": timestamp,
            "message": f"AWS SNS publish failed: {exc}",
            "reason": str(exc),
            "alert_payload": payload,
        }


def upload_scenario_snapshot(scenario_id: str, snapshot: dict[str, Any]) -> dict[str, Any]:
    """Upload a scenario evaluation snapshot to S3 if configured, else report unconfigured."""
    aws_status = get_aws_status()
    bucket = os.environ.get("AWS_S3_BUCKET", "").strip()
    prefix = os.environ.get("AWS_S3_PREFIX", "scenarios/").strip("/")
    key = f"{prefix}/{scenario_id}.json" if prefix else f"{scenario_id}.json"
    timestamp = datetime.now(timezone.utc).isoformat()

    if not bucket or not aws_status["credentials_configured"]:
        missing = []
        if not bucket:
            missing.append("AWS_S3_BUCKET")
        if not aws_status["credentials_configured"]:
            missing.append("AWS credentials")
        return {
            "status": "simulated",
            "mode": "local_only",
            "s3_configured": bool(bucket),
            "credentials_configured": aws_status["credentials_configured"],
            "s3_key": key,
            "timestamp": timestamp,
            "message": f"S3 snapshot upload skipped ({', '.join(missing)} not configured).",
        }

    try:
        client = boto3.client("s3", region_name=aws_status["region"])
        client.put_object(
            Bucket=bucket,
            Key=key,
            Body=json.dumps(snapshot, indent=2).encode("utf-8"),
            ContentType="application/json",
        )
        return {
            "status": "uploaded",
            "mode": "aws_s3",
            "s3_configured": True,
            "credentials_configured": True,
            "s3_key": f"s3://{bucket}/{key}",
            "timestamp": timestamp,
            "message": f"Uploaded snapshot to s3://{bucket}/{key}.",
        }
    except (ClientError, BotoCoreError) as exc:
        logger.warning("AWS S3 upload failed: %s", exc)
        return {
            "status": "error",
            "mode": "aws_s3_error",
            "s3_configured": True,
            "credentials_configured": True,
            "s3_key": key,
            "timestamp": timestamp,
            "message": f"AWS S3 upload failed: {exc}",
        }
