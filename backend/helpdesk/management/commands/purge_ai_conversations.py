from django.core.management.base import BaseCommand

from helpdesk.services import purge_old_conversations


class Command(BaseCommand):
    help = "Delete AI chats older than HELPDESK_CONVERSATION_DAYS."

    def handle(self, *args, **options):
        self.stdout.write(f"Deleted {purge_old_conversations()} old conversation(s).")
