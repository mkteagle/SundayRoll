"""Resolve a video upload only after checking the destination Flickr account."""
import argparse
from video_mirror import reconcile_part

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('photo_id')
    parser.add_argument('part', type=int)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument('--verified-flickr-id')
    action.add_argument('--confirmed-absent', action='store_true')
    args = parser.parse_args()
    reconcile_part(args.photo_id, args.part, args.verified_flickr_id, args.confirmed_absent)
