"""The demo seeder must never write into a production database."""

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase, override_settings


@override_settings(DEBUG=False)
class SeedDemoProductionTests(TestCase):
    def test_refused_when_debug_is_off(self):
        for arguments in ([], ["--fresh"], ["--for", "someone@example.com"]):
            with self.assertRaisesMessage(CommandError, "only runs with DEBUG on"):
                call_command("seed_demo", *arguments)
        self.assertFalse(get_user_model().objects.exists())
